/**
 * The tool registry: every tool this package serves and how to run it.
 *
 * Imported by the stdio server (`index.ts`) and, as `exponential-mcp/tools`, by
 * hosts that serve the same tools another way, such as the app's hosted MCP
 * endpoint. It has no side effects: it reads no config, touches no files and
 * never exits the process. The caller builds the `ExponentialClient`.
 */

import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { reads, writes } from './annotations.js';
import type {
  Action,
  ExponentialClient,
  GoalStatus,
  KeyResultStatus,
  Meeting,
  MeetingTypeFilter,
  Project,
  ProjectPriority,
  ProjectStatus,
  Workspace,
} from 'exponential-sdk';
import { DOMAINS, runDomainTool, toolDefinition } from './domains/index.js';
import { AGENT_GUIDANCE_TOOLS, AGENT_GUIDANCE_TOOL_NAMES, runAgentGuidanceTool } from './agentGuidance.js';
import { RUN_TOOLS, RUN_TOOL_NAMES, runRunTool, type RunContext } from './runTools.js';

export type { RunContext } from './runTools.js';

export interface ToolOptions {
  /**
   * The Agent run this session serves. The three run tools (`report_progress`,
   * `ask_owner`, `finish_run`) are listed and callable only when it is set; a
   * host that is not running an Agent run never passes it.
   */
  runContext?: RunContext | null;
}

/**
 * `undefined` = leave the field alone, `null` = clear it, otherwise a Date.
 * MCP arguments arrive as JSON, so an explicit clear can be either a real null
 * or the string "null" depending on how the model emits it.
 */
function parseDateArg(raw: unknown): Date | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === 'null') return null;
  const parsed = new Date(raw as string);
  if (isNaN(parsed.getTime())) {
    throw new Error(`Invalid date "${String(raw)}". Use an ISO datetime, or null to clear.`);
  }
  return parsed;
}

const SUMMARY_PREVIEW_CHARS = 400;
const DEFAULT_MEETING_LIMIT = 30;

/**
 * A meeting row as it comes off the list read is ~3k characters of metadata
 * plus the full transcript, summary and notes bodies — a single hour-long
 * transcript is easily 50k+ characters, and the server offers no limit or
 * projection. The list tool sends a compact row with a summary preview; the
 * detail tool sends everything except the transcript unless asked.
 */
function meetingListRow(m: Meeting): Record<string, unknown> {
  const summary = m.summary ?? null;
  const truncated = summary !== null && summary.length > SUMMARY_PREVIEW_CHARS;
  return {
    id: m.id,
    title: m.title,
    description: m.description,
    meetingDate: m.meetingDate,
    createdAt: m.createdAt,
    durationSeconds: m.durationSeconds ?? null,
    participantCount: m.participantCount ?? null,
    projectId: m.projectId,
    project: m.project ?? null,
    workspaceId: m.workspaceId,
    archivedAt: m.archivedAt,
    source: m.sourceIntegration?.provider ?? null,
    participants: (m.participants ?? []).map((p) => ({ id: p.id, name: p.name, email: p.email })),
    actions: m.actions ?? [],
    summaryPreview: truncated ? summary.slice(0, SUMMARY_PREVIEW_CHARS) + '…' : summary,
    summaryTruncated: truncated,
    hasNotes: Boolean(m.notes),
    hasTranscript: Boolean(m.transcription),
  };
}

function meetingDetail(m: Meeting, includeTranscript: boolean): Record<string, unknown> {
  // sentencesJson / analyticsJson are the server's internal processing
  // artefacts; they are not part of the SDK type and never useful to a model.
  const { transcription, sentencesJson, analyticsJson, ...rest } = m as Meeting & {
    sentencesJson?: unknown;
    analyticsJson?: unknown;
  };
  return {
    ...rest,
    hasTranscript: Boolean(transcription),
    ...(includeTranscript ? { transcription } : {}),
  };
}

// Hand-written tool definitions
const TOOLS: Tool[] = [
  {
    name: 'get_projects',
    annotations: reads('List projects'),
    description: 'List all projects in Exponential. Returns project names, status, and progress.',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: {
          type: 'string',
          description: 'Optional workspace ID to filter projects'
        }
      }
    }
  },
  {
    name: 'get_project',
    annotations: reads('Get project'),
    description:
      'Fetch one project with its relations: the objectives and key results it is linked to, DRI, team, dates, description, and linked meetings. get_projects returns none of the OKR links, so this is the tool for "what is this project driving?". It does NOT include the project\'s tasks — use get_actions with projectId for those. Accepts a project ID, a slug, or the slug-id form from app URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Project ID, slug, or the compound slug-id from an app URL'
        }
      },
      required: ['id']
    }
  },
  {
    name: 'create_project',
    annotations: writes('Create project'),
    description:
      'Create a new project. Only name is required; status defaults to ACTIVE and priority to NONE. Pass workspaceId (from get_workspaces) to file it in a workspace, or omit it for a personal project. Returns the new project ID.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Project name' },
        description: { type: 'string', description: 'Project description' },
        workspaceId: { type: 'string', description: 'Workspace ID; omit for a personal project' },
        status: {
          type: 'string',
          enum: ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'],
          description: 'Lifecycle status (default ACTIVE)'
        },
        priority: {
          type: 'string',
          enum: ['HIGH', 'MEDIUM', 'LOW', 'NONE'],
          description: 'Priority (default NONE)'
        },
        productId: { type: 'string', description: 'Product ID (same workspace)' },
        driId: { type: 'string', description: 'User ID of the directly responsible individual' },
        goalIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Objective IDs (integers, passed as strings) to link'
        },
        keyResultIds: { type: 'array', items: { type: 'string' }, description: 'Key result IDs to link' },
        startDate: { type: 'string', description: 'ISO datetime' },
        endDate: { type: 'string', description: 'ISO datetime' }
      },
      required: ['name']
    }
  },
  {
    name: 'update_project',
    annotations: writes('Update project'),
    description:
      'Update a project: rename, change status or priority, edit the description, set dates, or re-link it to objectives / key results. Only the fields you pass are changed. goalIds and keyResultIds REPLACE the existing links wholesale — read get_project first and pass the full set you want to keep. An empty keyResultIds clears the key-result links; an empty goalIds is ignored by the server.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Project ID' },
        name: { type: 'string', description: 'New name' },
        description: {
          type: 'string',
          description: 'New description. Pass an empty string to blank it.'
        },
        status: {
          type: 'string',
          enum: ['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED'],
          description: 'New lifecycle status'
        },
        priority: {
          type: 'string',
          enum: ['HIGH', 'MEDIUM', 'LOW', 'NONE'],
          description: 'New priority'
        },
        driId: {
          type: 'string',
          description: 'User ID of the directly responsible individual, or null to clear'
        },
        goalIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Objective IDs (integers, passed as strings) to link — replaces the current set'
        },
        keyResultIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Key result IDs to link — replaces the current set; [] clears'
        },
        startDate: { type: 'string', description: 'ISO datetime, or null to clear' },
        endDate: { type: 'string', description: 'ISO datetime, or null to clear' },
        reviewDate: { type: 'string', description: 'ISO datetime, or null to clear' },
        nextActionDate: { type: 'string', description: 'ISO datetime, or null to clear' }
      },
      required: ['id']
    }
  },
  {
    name: 'get_actions',
    annotations: reads('List actions'),
    description:
      'List actions/tasks, optionally filtered by project or status. This is a flat list with no date filtering — to answer "what should I work on today" or "what am I behind on", use get_todays_actions instead.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          description: 'Filter by project ID'
        },
        status: {
          type: 'string',
          enum: ['ACTIVE', 'COMPLETED', 'CANCELLED'],
          description: 'Filter by status (default: ACTIVE)'
        }
      }
    }
  },
  {
    name: 'get_todays_actions',
    annotations: reads('Today\'s actions'),
    description:
      "What is on the user's plate right now, split into overdue / today / inbox. This is the same set the /today page renders, across all workspaces. Use this FIRST for any question about today, this week, priorities, what to work on, or what the user is behind on — it is the only tool that surfaces overdue work. Returns action IDs, so pair it with update_action, defer_actions, or reschedule_actions to act on what it finds.",
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: {
          type: 'string',
          description: 'Optional workspace ID. Omit to span all workspaces (usually what you want).'
        }
      }
    }
  },
  {
    name: 'get_overdue_triage',
    annotations: reads('Overdue triage'),
    description:
      'Explain WHY the overdue pile is the size it is, before proposing what to do about it. Splits overdue actions into "cohorts" — groups sharing one exact timestamp, the fingerprint of a bulk write like a generated project plan, which were almost certainly never individually due — and "loose" individually-dated actions, which are real missed commitments. Use this whenever the user has a lot of overdue work: recommend defer_actions (amnesty) for cohorts and a real decision for loose items. Rescheduling a cohort just re-inflicts the pile tomorrow.',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: {
          type: 'string',
          description: 'Optional workspace ID. Omit to span all workspaces.'
        }
      }
    }
  },
  {
    name: 'update_action',
    annotations: writes('Update action'),
    description:
      'Update an action: rename, re-prioritise, move project, change status, or set its dates. scheduledStart is the "do date" — when the user plans to work on it — and it is what /today partitions on, taking precedence over dueDate. To move something out of the overdue bucket you must set scheduledStart; changing dueDate alone will not do it.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Action ID' },
        name: { type: 'string', description: 'New name' },
        description: { type: 'string', description: 'New description' },
        projectId: {
          type: ['string', 'null'],
          description: 'Move to this project ID, or null to take the action out of its project (it keeps its workspace)'
        },
        status: {
          type: 'string',
          enum: ['ACTIVE', 'COMPLETED', 'CANCELLED'],
          description: 'New status'
        },
        dueDate: {
          type: 'string',
          description: 'Deadline as an ISO datetime, or null to clear'
        },
        scheduledStart: {
          type: 'string',
          description: 'Do-date as an ISO datetime (e.g. 2026-08-05T09:00:00Z), or null to clear'
        },
        scheduledEnd: {
          type: 'string',
          description: 'End of the time block as an ISO datetime, or null to clear'
        }
      },
      required: ['id']
    }
  },
  {
    name: 'defer_actions',
    annotations: writes('Defer actions'),
    description:
      'Amnesty: clear the dates on these actions so they fall back to their project backlog untimed. Use for work that was never really due on the date it carries — most often a bulk-created cohort from get_overdue_triage. The actions stay ACTIVE and are not deleted or archived; they simply stop counting as overdue. Prefer this over reschedule_actions when the dates were never a real commitment.',
    inputSchema: {
      type: 'object',
      properties: {
        actionIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Action IDs to defer'
        }
      },
      required: ['actionIds']
    }
  },
  {
    name: 'reschedule_actions',
    annotations: writes('Reschedule actions'),
    description:
      'Move actions to a new do-date, for work that genuinely is still due, just later. Sets scheduledStart, pushing dueDate forward only where it would otherwise fall before it. If the actions were bulk-created and never individually due, use defer_actions instead — rescheduling them only re-inflicts the same pile tomorrow.',
    inputSchema: {
      type: 'object',
      properties: {
        actionIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Action IDs to reschedule'
        },
        date: {
          type: 'string',
          description: 'New do-date as an ISO datetime (e.g. 2026-08-05T09:00:00Z)'
        }
      },
      required: ['actionIds', 'date']
    }
  },
  {
    name: 'create_action',
    annotations: writes('Create action'),
    description:
      'Create a new action/task from natural language. Dates ("tomorrow", "next week") are parsed out of the text, and a project named explicitly ("for X project", "add to X", "on X project", "X project") is matched among the open projects of ONE workspace: workspaceId if you pass it, else your default workspace, else Personal. The action always lands in a workspace. Pass projectId to file it into a known project and skip matching.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'Action description (can include "tomorrow", "next week", "for X project", etc.)'
        },
        workspaceId: {
          type: 'string',
          description: 'Workspace to file into and to match project names in (default: the project\'s workspace, else your default workspace, else Personal)'
        },
        projectId: {
          type: 'string',
          description: 'Project to file into; skips project-name matching. Its workspace wins over workspaceId.'
        }
      },
      required: ['text']
    }
  },
  {
    name: 'complete_action',
    annotations: writes('Complete action'),
    description: 'Mark an action as completed',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Action ID to complete'
        }
      },
      required: ['id']
    }
  },
  {
    name: 'get_goals',
    annotations: reads('List objectives'),
    description:
      "List objectives (goals). Each objective carries its linked projects, which is how work ladders up to an OKR: every action has a projectId. Objectives have INTEGER ids — key results, which are separate, have CUIDs (see get_key_results). Use tree: true for the annual → quarterly cascade.",
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: {
          type: 'string',
          description:
            'Optional workspace ID. With it the list is workspace-wide (every member\'s objectives); without it you get your own.'
        },
        period: {
          type: 'string',
          description: 'Optional period filter, e.g. "Q3-2026" or "Annual-2026"'
        },
        status: {
          type: 'string',
          description: 'Optional status: planned, active, completed, archived, on-hold'
        },
        tree: {
          type: 'boolean',
          description:
            'Return objectives nested parent → child (up to 5 levels), each with its projects and key results, instead of a flat list'
        }
      }
    }
  },
  {
    name: 'get_key_results',
    annotations: reads('List key results'),
    description:
      "List key results — the measurable half of an OKR. By default groups them under their objectives (the richest read: one call for 'how is the quarter going'). Pass flat: true for a bare list. Key result ids are CUIDs; the goalId tying one to its objective is an integer.",
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: {
          type: 'string',
          description:
            "Optional workspace ID. With it the list is workspace-wide (every member's key results); without it you get your own."
        },
        period: {
          type: 'string',
          description: 'Optional period filter, e.g. "Q3-2026"'
        },
        goalId: {
          type: 'number',
          description: 'Optional objective ID (an integer). Only applies with flat: true.'
        },
        status: {
          type: 'string',
          description:
            'Optional status: not-started, on-track, at-risk, off-track, achieved. Only applies with flat: true.'
        },
        flat: {
          type: 'boolean',
          description: 'Return a flat list of key results rather than grouping them by objective'
        }
      }
    }
  },
  {
    name: 'get_meetings',
    annotations: reads('List meetings'),
    description:
      'List meetings the user can see — ones they own or attended, plus those on their projects and workspaces — newest first. Each row has metadata, participants, linked actions and a short preview of the AI summary; the full summary, notes and transcript are only in get_meeting. Use this to answer "when did I last meet Y" or to find a meeting ID, then get_meeting for what was actually said.',
    inputSchema: {
      type: 'object',
      properties: {
        workspaceId: {
          type: 'string',
          description: 'Optional workspace ID to restrict to one workspace'
        },
        meetingType: {
          type: 'string',
          enum: ['all', 'mine', 'one_on_one'],
          description:
            'all (default) — everything visible; mine — meetings the user owns or attended; one_on_one — exactly two participants'
        },
        includeArchived: {
          type: 'boolean',
          description: 'Include archived meetings (default false)'
        },
        limit: {
          type: 'number',
          description: 'Max meetings to return, newest first (default 30)'
        }
      }
    }
  },
  {
    name: 'get_meeting',
    annotations: reads('Get meeting'),
    description:
      'Fetch one meeting in full: participants with speaker labels, linked actions, the AI summary, and the meeting notes. The raw transcript is omitted unless includeTranscript is true — it can be tens of thousands of characters, so only pull it when the summary and notes are not enough.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Meeting ID' },
        includeTranscript: {
          type: 'boolean',
          description: 'Also return the raw transcript text (default false)'
        }
      },
      required: ['id']
    }
  },
  {
    name: 'create_meeting',
    annotations: writes('Create meeting'),
    description:
      'Record a meeting in Exponential from a transcript or notes the user gives you. transcription is required by the server — if the user only has notes, put the notes text there too. A project-linked meeting inherits its project\'s workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Meeting title' },
        transcription: {
          type: 'string',
          description: 'Raw transcript text (required, at least one character)'
        },
        notes: { type: 'string', description: 'Meeting notes (Markdown)' },
        description: { type: 'string', description: 'Short description' },
        meetingDate: {
          type: 'string',
          description: 'When the meeting happened, as an ISO datetime (defaults to now)'
        },
        projectId: { type: 'string', description: 'Link to this project' },
        workspaceId: { type: 'string', description: 'Workspace ID (ignored when projectId is set)' },
        participants: {
          type: 'array',
          description: 'Who attended. Each entry needs at least one of userId, contactId, or email.',
          items: {
            type: 'object',
            properties: {
              userId: { type: 'string' },
              contactId: { type: 'string' },
              email: { type: 'string' },
              name: { type: 'string' }
            }
          }
        }
      },
      required: ['title', 'transcription']
    }
  },
  {
    name: 'update_meeting',
    annotations: writes('Update meeting'),
    description:
      'Edit a meeting\'s title, description, summary, date, or REPLACE its notes wholesale. To add to existing notes without rewriting them, use append_meeting_notes instead. Only the fields you pass are changed.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Meeting ID' },
        title: { type: 'string', description: 'New title' },
        description: { type: 'string', description: 'New description' },
        summary: { type: 'string', description: 'New summary' },
        notes: { type: 'string', description: 'Replacement notes body (Markdown)' },
        meetingDate: {
          type: 'string',
          description: 'When the meeting happened, as an ISO datetime, or null to clear'
        }
      },
      required: ['id']
    }
  },
  {
    name: 'append_meeting_notes',
    annotations: writes('Append meeting notes'),
    description:
      'Append a block of text to a meeting\'s notes, separated by a blank line, creating the notes if there are none yet. This is the safe way to add a follow-up, decision, or action list to a meeting without clobbering what is already there.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Meeting ID' },
        text: { type: 'string', description: 'Text to append (Markdown)' }
      },
      required: ['id', 'text']
    }
  },
  {
    name: 'search',
    annotations: reads('Search'),
    description:
      "Global search across everything the user can access — projects, actions/tasks, goals, workspaces, pages, meetings and more. Same coverage as the app's Cmd+K palette; matches titles. Set semantic: true to search the workspace's Knowledge index by meaning instead (meetings, resources, documents and pages, each with its best-matching passage) — that needs workspaceId. For pages only, the `pages` tool's search operation is more precise. Returns typed results with ids, workspace, and app URL.",
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query (3+ characters when semantic)'
        },
        workspaceId: {
          type: 'string',
          description: 'Workspace ID to restrict results to one workspace. Required when semantic is true.'
        },
        limit: {
          type: 'number',
          description: 'Max results per entity type (1-25, default 10); max sources when semantic (1-20, default 5)'
        },
        semantic: {
          type: 'boolean',
          description: 'Search by meaning over the Knowledge index instead of matching titles'
        },
        sourceTypes: {
          type: 'array',
          items: { type: 'string', enum: ['transcription', 'resource', 'document', 'page'] },
          description: 'With semantic: restrict to these source kinds'
        }
      },
      required: ['query']
    }
  },
  {
    name: 'get_workspaces',
    annotations: reads('List workspaces'),
    description: 'List all workspaces the user has access to',
    inputSchema: {
      type: 'object',
      properties: {}
    }
  }
];

/** Every tool, in the order `tools/list` returns them. */
export function listTools(options: ToolOptions = {}): Tool[] {
  return [
    ...(options.runContext ? RUN_TOOLS : []),
    ...TOOLS,
    ...AGENT_GUIDANCE_TOOLS,
    ...[...DOMAINS.values()].map(toolDefinition),
  ];
}

/**
 * Run one tool as the principal `client` authenticates as. A failure comes back
 * as an `isError` result rather than a throw, so a host can return it as is.
 */
export async function callTool(
  client: ExponentialClient,
  name: string,
  args: Record<string, unknown> | undefined,
  options: ToolOptions = {}
): Promise<CallToolResult> {
  // create_action needs a procedure the SDK does not wrap.
  const trpcClient = (client as unknown as { client: any }).client;
  const { runContext } = options;

  try {
    if (runContext && RUN_TOOL_NAMES.has(name)) {
      const result = await runRunTool(client, runContext, name, args);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }

    if (AGENT_GUIDANCE_TOOL_NAMES.has(name)) {
      return await runAgentGuidanceTool(client, name, args as Record<string, unknown> | undefined);
    }

    const domain = DOMAINS.get(name);
    if (domain) {
      const result = await runDomainTool(domain, client, args);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    }

    switch (name) {
      case 'get_projects': {
        const projects: Project[] = await client.projects.list({
          workspaceId: args?.workspaceId as string,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(projects, null, 2),
            },
          ],
        };
      }

      case 'get_project': {
        const project = await client.projects.get(args?.id as string);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(project, null, 2),
            },
          ],
        };
      }

      case 'create_project': {
        const project = await client.projects.create({
          name: args?.name as string,
          description: args?.description as string | undefined,
          workspaceId: args?.workspaceId as string | undefined,
          status: args?.status as ProjectStatus | undefined,
          priority: args?.priority as ProjectPriority | undefined,
          productId: args?.productId as string | undefined,
          driId: args?.driId as string | undefined,
          goalIds: args?.goalIds as string[] | undefined,
          keyResultIds: args?.keyResultIds as string[] | undefined,
          startDate: parseDateArg(args?.startDate) ?? undefined,
          endDate: parseDateArg(args?.endDate) ?? undefined,
        });
        return {
          content: [
            {
              type: 'text',
              text: `Created project: ${project.name} (ID: ${project.id})`,
            },
          ],
        };
      }

      case 'update_project': {
        // `null` clears driId; the string "null" is the JSON-as-text form the
        // model sometimes emits, same as parseDateArg handles for dates.
        const rawDri = args?.driId;
        const driId =
          rawDri === undefined ? undefined : rawDri === null || rawDri === 'null' ? null : (rawDri as string);
        const project = await client.projects.update({
          id: args?.id as string,
          name: args?.name as string | undefined,
          description: args?.description as string | undefined,
          status: args?.status as ProjectStatus | undefined,
          priority: args?.priority as ProjectPriority | undefined,
          driId,
          goalIds: args?.goalIds as string[] | undefined,
          keyResultIds: args?.keyResultIds as string[] | undefined,
          startDate: parseDateArg(args?.startDate),
          endDate: parseDateArg(args?.endDate),
          reviewDate: parseDateArg(args?.reviewDate),
          nextActionDate: parseDateArg(args?.nextActionDate),
        });
        return {
          content: [
            {
              type: 'text',
              text: `Updated project: ${project.name} (ID: ${project.id})`,
            },
          ],
        };
      }

      case 'get_actions': {
        const status = args?.status as string | undefined;
        const projectId = args?.projectId as string | undefined;
        let actions: Action[];

        if (status === 'COMPLETED') {
          actions = await client.actions.getKanban({
            projectId,
            status: 'DONE',
          });
        } else if (status === 'CANCELLED') {
          actions = await client.actions.getKanban({
            projectId,
            status: 'CANCELLED',
          });
        } else {
          actions = await client.actions.list({ projectId });
        }

        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(actions, null, 2),
            },
          ],
        };
      }

      case 'get_todays_actions': {
        const todays = await client.actions.getTodaysActions(
          args?.workspaceId as string | undefined,
        );
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(todays, null, 2),
            },
          ],
        };
      }

      case 'get_overdue_triage': {
        const triage = await client.actions.getOverdueTriage(
          args?.workspaceId as string | undefined,
        );
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(triage, null, 2),
            },
          ],
        };
      }

      case 'create_action': {
        // quickCreate's input field is `name`, not `text` -- it parses natural
        // language out of the name itself (dates, project names) when
        // parseNaturalLanguage is on, which it is by default.
        // It returns `{ success, message, title, url, action, parsing }`: the
        // created Action's name and id live under `.action`.
        const workspaceId = typeof args?.workspaceId === 'string' && args.workspaceId ? args.workspaceId : undefined;
        const projectId = typeof args?.projectId === 'string' && args.projectId ? args.projectId : undefined;
        const result = await trpcClient.action.quickCreate.mutate({
          name: args?.text as string,
          ...(workspaceId ? { workspaceId } : {}),
          ...(projectId ? { projectId } : {}),
        });
        const { action, url } = result;
        return {
          content: [
            {
              type: 'text',
              text:
                `Created action: ${action.name} (ID: ${action.id})` +
                (action.project ? `\nProject: ${action.project.name} (ID: ${action.project.id})` : '') +
                (url ? `\n${url}` : ''),
            },
          ],
        };
      }

      case 'update_action': {
        const action = await client.actions.update({
          id: args?.id as string,
          name: args?.name as string | undefined,
          description: args?.description as string | undefined,
          projectId: args?.projectId as string | null | undefined,
          status: args?.status as 'ACTIVE' | 'COMPLETED' | 'CANCELLED' | undefined,
          dueDate: parseDateArg(args?.dueDate),
          scheduledStart: parseDateArg(args?.scheduledStart),
          scheduledEnd: parseDateArg(args?.scheduledEnd),
        });
        return {
          content: [
            {
              type: 'text',
              text: `Updated: ${action.name} (ID: ${action.id})`,
            },
          ],
        };
      }

      case 'defer_actions': {
        const result = await client.actions.bulkDefer(args?.actionIds as string[]);
        return {
          content: [
            {
              type: 'text',
              text: result.message,
            },
          ],
        };
      }

      case 'reschedule_actions': {
        const when = new Date(args?.date as string);
        if (isNaN(when.getTime())) {
          throw new Error(`Invalid date "${String(args?.date)}". Use an ISO datetime.`);
        }
        const result = await client.actions.bulkReschedule(
          args?.actionIds as string[],
          when,
        );
        return {
          content: [
            {
              type: 'text',
              text: `Rescheduled ${result.count} action${result.count === 1 ? '' : 's'} to ${when.toISOString()}`,
            },
          ],
        };
      }

      case 'complete_action': {
        const action = await client.actions.update({
          id: args?.id as string,
          status: 'COMPLETED',
        });
        return {
          content: [
            {
              type: 'text',
              text: `Completed: ${action.name}`,
            },
          ],
        };
      }

      // Goes through the SDK's GoalsApi rather than a raw tRPC path. The old
      // implementation called `goal.list`, which does not exist — the tool
      // hard-errored with `No procedure found on path "goal.list"` on every
      // invocation.
      case 'get_goals': {
        const workspaceId = args?.workspaceId as string | undefined;
        const period = args?.period as string | undefined;
        const status = args?.status as GoalStatus | undefined;
        const goals = args?.tree
          ? await client.goals.tree({ workspaceId, status })
          : await client.goals.list({ workspaceId, period, status });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(goals, null, 2),
            },
          ],
        };
      }

      case 'get_key_results': {
        const workspaceId = args?.workspaceId as string | undefined;
        const period = args?.period as string | undefined;
        const keyResults = args?.flat
          ? await client.goals.keyResults.list({
              workspaceId,
              period,
              goalId: args?.goalId as number | undefined,
              status: args?.status as KeyResultStatus | undefined,
            })
          : await client.goals.keyResults.byObjective({ workspaceId, period });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(keyResults, null, 2),
            },
          ],
        };
      }

      case 'get_meetings': {
        const meetings = await client.meetings.list({
          workspaceId: args?.workspaceId as string | undefined,
          meetingType: args?.meetingType as MeetingTypeFilter | undefined,
          includeArchived: args?.includeArchived as boolean | undefined,
        });
        const limit = Math.max(1, Number(args?.limit) || DEFAULT_MEETING_LIMIT);
        const when = (m: Meeting) => new Date(m.meetingDate ?? m.createdAt).getTime();
        const rows = [...meetings]
          .sort((a, b) => when(b) - when(a))
          .slice(0, limit)
          .map(meetingListRow);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                { total: meetings.length, returned: rows.length, meetings: rows },
                null,
                2,
              ),
            },
          ],
        };
      }

      case 'get_meeting': {
        const meeting = await client.meetings.get(args?.id as string);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                meetingDetail(meeting, Boolean(args?.includeTranscript)),
                null,
                2,
              ),
            },
          ],
        };
      }

      case 'create_meeting': {
        const meetingDate = parseDateArg(args?.meetingDate);
        const meeting = await client.meetings.create({
          title: args?.title as string,
          transcription: args?.transcription as string,
          notes: args?.notes as string | undefined,
          description: args?.description as string | undefined,
          meetingDate: meetingDate ?? undefined,
          projectId: args?.projectId as string | undefined,
          workspaceId: args?.workspaceId as string | undefined,
          participants: args?.participants as
            | { userId?: string; contactId?: string; email?: string; name?: string }[]
            | undefined,
        });
        return {
          content: [
            {
              type: 'text',
              text: `Created meeting: ${meeting.title ?? '(untitled)'} (ID: ${meeting.id})`,
            },
          ],
        };
      }

      case 'update_meeting': {
        const meeting = await client.meetings.update({
          id: args?.id as string,
          title: args?.title as string | undefined,
          description: args?.description as string | undefined,
          summary: args?.summary as string | undefined,
          notes: args?.notes as string | undefined,
          meetingDate: parseDateArg(args?.meetingDate),
        });
        return {
          content: [
            {
              type: 'text',
              text: `Updated meeting: ${meeting.title ?? '(untitled)'} (ID: ${meeting.id})`,
            },
          ],
        };
      }

      case 'append_meeting_notes': {
        const meeting = await client.meetings.appendNotes(
          args?.id as string,
          args?.text as string,
        );
        return {
          content: [
            {
              type: 'text',
              text: `Appended to notes of: ${meeting.title ?? '(untitled)'} (ID: ${meeting.id})`,
            },
          ],
        };
      }

      case 'search': {
        if (args?.semantic) {
          const workspaceId = args?.workspaceId as string | undefined;
          if (!workspaceId) {
            throw new Error('semantic search runs one workspace at a time: pass workspaceId (see get_workspaces).');
          }
          const knowledge = await client.search.knowledge({
            query: args?.query as string,
            workspaceId,
            limit: args?.limit as number | undefined,
            sourceTypes: args?.sourceTypes as ('transcription' | 'resource' | 'document' | 'page')[] | undefined,
          });
          return {
            content: [{ type: 'text', text: JSON.stringify(knowledge, null, 2) }],
          };
        }
        const results = await client.search.global({
          query: args?.query as string,
          workspaceId: args?.workspaceId as string | undefined,
          limit: args?.limit as number | undefined,
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(results, null, 2),
            },
          ],
        };
      }

      case 'get_workspaces': {
        const workspaces: Workspace[] = await client.workspaces.list();
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(workspaces, null, 2),
            },
          ],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return {
      content: [
        {
          type: 'text',
          text: `Error: ${message}`,
        },
      ],
      isError: true,
    };
  }
}
