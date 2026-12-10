import { z } from 'zod';
import { type Domain, date, id, op } from './framework.js';

const clearableDate = (what: string) => date(what).nullable().optional().describe(`${what} (ISO 8601; null to clear)`);

export const projects: Domain = {
  name: 'projects',
  description:
    'Projects: containers of actions, optionally linked to a product, objectives (goals) and key results, with posted project updates (status and health). Their actions are in the `actions` tool; workspaces in `workspaces`.',
  operations: {
    list: op({
      effect: 'read',
      summary:
        'List projects you can see. Carries no OKR links — use get for those. Pass query to search by name (case-insensitive), and limit/cursor to page: with any of query, limit or cursor the result is { items, nextCursor } (newest first, limit default 50, max 100; pass nextCursor back as cursor, null on the last page). Without them it is the full array, as before.',
      params: z.object({
        workspaceId: z
          .string()
          .optional()
          .describe('Workspace ID (see the `workspaces` tool); omit for all workspaces'),
        includeActions: z.boolean().optional().describe('Include each project\'s actions (full array only, not with paging)'),
        query: z.string().min(1).max(200).optional().describe('Case-insensitive name search'),
        limit: z.number().int().min(1).max(100).optional().describe('Page size (default 50, max 100)'),
        cursor: z.string().optional().describe('nextCursor from the previous page'),
      }),
      run: (client, { workspaceId, includeActions, query, limit, cursor }) =>
        query !== undefined || limit !== undefined || cursor !== undefined
          ? client.projects.page({ workspaceId, query, limit, cursor })
          : client.projects.list({ workspaceId, includeActions }),
    }),
    get: op({
      effect: 'read',
      summary:
        'Get one project with its actions, linked objectives and key results, DRI and team — the only way to see what a project is driving.',
      params: z.object({
        id: z.string().describe('Project cuid, slug, or the `slug-cuid` form from app URLs'),
      }),
      run: (client, { id }) => client.projects.get(id),
    }),
    create: op({
      effect: 'write',
      summary:
        'Create a project. Only name is required; status defaults to ACTIVE, priority to NONE. Omit workspaceId for a personal project. Returns the new project with its id.',
      params: z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        workspaceId: z.string().optional().describe('Workspace ID (see the `workspaces` tool); omit for a personal project'),
        status: z.enum(['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED']).optional(),
        priority: z.enum(['HIGH', 'MEDIUM', 'LOW', 'NONE']).optional(),
        productId: z.string().optional().describe('Product ID — must be in the same workspace'),
        driId: z.string().optional().describe('User ID of the directly responsible individual'),
        teamId: z.string().optional(),
        goalIds: z.array(z.string()).optional().describe('Objective links; integer goal ids as strings'),
        keyResultIds: z.array(z.string()).optional(),
        lifeDomainIds: z.array(z.number().int()).optional(),
        reviewDate: date('Review date').optional(),
        nextActionDate: date('Next action date').optional(),
        startDate: date('Start date').optional(),
        endDate: date('End date').optional(),
      }),
      run: (client, params) => client.projects.create(params),
    }),
    update: op({
      effect: 'write',
      summary:
        'Update a project. Only the fields you pass change (omitted name/status/priority cost one extra read).',
      params: z.object({
        id: id('Project'),
        name: z.string().optional(),
        description: z.string().optional().describe("Pass '' to blank it; there is no null-to-clear"),
        status: z.enum(['ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED']).optional(),
        priority: z.enum(['HIGH', 'MEDIUM', 'LOW', 'NONE']).optional(),
        productId: z.string().nullable().optional().describe('Product ID (null to unlink)'),
        workspaceId: z.string().nullable().optional().describe('Workspace ID (null makes the project personal)'),
        driId: z.string().nullable().optional().describe('User ID of the directly responsible individual (null to clear)'),
        goalIds: z
          .array(z.string())
          .optional()
          .describe('Replace objective links; integer goal ids as strings. [] is a no-op, not a clear'),
        outcomeIds: z.array(z.string()).optional(),
        keyResultIds: z.array(z.string()).optional().describe('Replace key-result links wholesale; [] clears them'),
        lifeDomainIds: z.array(z.number().int()).optional(),
        reviewDate: clearableDate('Review date'),
        nextActionDate: clearableDate('Next action date'),
        startDate: clearableDate('Start date'),
        endDate: clearableDate('End date'),
      }),
      run: (client, params) => client.projects.update(params),
    }),
    list_updates: op({
      effect: 'read',
      summary:
        "List a project's updates, newest first. A project update is the short posted status (where the project stands, with a health value) shown at the top of the Status card on the project's Overview tab.",
      params: z.object({
        projectId: id('Project'),
        limit: z.number().int().min(1).max(50).optional().describe('How many to return (default 10)'),
      }),
      run: (client, { projectId, limit }) => client.projectUpdates.list(projectId, { limit }),
    }),
    add_update: op({
      effect: 'write',
      summary:
        'Post a project update: one or two sentences on where the project stands and what it waits on, with a health value. It replaces the previous update as the one the Overview tab shows. Needs edit access to the project. Post what a person or the work itself told you; do not invent a status.',
      params: z.object({
        projectId: id('Project'),
        content: z.string().trim().min(1).max(10000).describe('The update, in Markdown'),
        health: z.enum(['on-track', 'at-risk', 'off-track']),
      }),
      run: (client, params) => client.projectUpdates.add(params),
    }),
    delete_update: op({
      effect: 'delete',
      summary: 'Delete one of your own project updates. No undo.',
      params: z.object({ updateId: id('Project update') }),
      run: (client, { updateId }) => client.projectUpdates.delete(updateId),
    }),
    delete: op({
      effect: 'delete',
      summary: 'Delete a project AND all its actions. No undo.',
      params: z.object({ id: id('Project') }),
      run: (client, { id }) => client.projects.delete(id),
    }),
  },
};
