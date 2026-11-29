import { z } from 'zod';
import { normaliseLabelRuleMatch, type ExponentialClient } from 'exponential-sdk';
import { type Domain, id, op, workspaceId } from './framework.js';

const RULE_KINDS = ['REPO', 'EPIC', 'TYPE', 'PRODUCT'] as const;

export const FORBIDDEN_RULES_MESSAGE = 'Only workspace owners and admins can change label rules.';

const ruleKind = z
  .enum(RULE_KINDS)
  .describe("What the rule compares: the ticket's linked PR repo, epic, type or product");

const ruleMatch = z
  .string()
  .min(1)
  .max(300)
  .describe('REPO: owner/name or a GitHub URL. TYPE: a ticket type, any case (BUG). EPIC: an epic ID. PRODUCT: a product ID.');

const ruleTagId = id('Label (tag) to add; from list. Global or from this workspace');

/** A FORBIDDEN from the server becomes the one message an admin needs. */
async function asAdmin<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const code = (error as { data?: { code?: string } } | null)?.data?.code;
    if (code === 'FORBIDDEN') throw new Error(FORBIDDEN_RULES_MESSAGE);
    throw error;
  }
}

type WantedRule = { kind: (typeof RULE_KINDS)[number]; match: string; tagId: string };

/**
 * Make a workspace's rules match `rules`: add the missing ones, keep the
 * rest, and delete rules not in the list only when `prune` is set.
 */
export async function applyLabelRules(
  client: ExponentialClient,
  params: { workspaceId: string; rules: WantedRule[]; dryRun?: boolean; prune?: boolean },
) {
  const key = (kind: string, match: string, tagId: string) => `${kind}\u0000${match}\u0000${tagId}`;
  const wanted = new Map<string, WantedRule>();
  for (const [index, rule] of params.rules.entries()) {
    const match = normaliseLabelRuleMatch(rule.kind, rule.match);
    if (!match) throw new Error(`Rule ${index + 1}: "${rule.match}" is not a valid ${rule.kind} match.`);
    wanted.set(key(rule.kind, match, rule.tagId), { ...rule, match });
  }
  const existing = await client.labels.listRules(params.workspaceId);
  // The server stores matches normalised; normalise again so an older or
  // hand-entered row still compares equal.
  const existingKey = (r: (typeof existing)[number]) =>
    key(r.kind, normaliseLabelRuleMatch(r.kind, r.match) ?? r.match, r.tag.id);
  const existingKeys = new Set(existing.map(existingKey));
  const toAdd = [...wanted.entries()].filter(([k]) => !existingKeys.has(k)).map(([, r]) => r);
  const kept = existing.filter((r) => wanted.has(existingKey(r)));
  const extra = existing.filter((r) => !wanted.has(existingKey(r)));

  const added: unknown[] = [];
  const deleted: unknown[] = [];
  if (params.dryRun) {
    added.push(...toAdd);
    if (params.prune) deleted.push(...extra);
  } else {
    await asAdmin(async () => {
      for (const rule of toAdd) {
        added.push(await client.labels.createRule({ workspaceId: params.workspaceId, ...rule }));
      }
      if (params.prune) {
        for (const rule of extra) {
          await client.labels.deleteRule(rule.id);
          deleted.push(rule);
        }
      }
    });
  }
  return {
    dryRun: params.dryRun === true,
    prune: params.prune === true,
    added,
    kept,
    deleted,
    notInList: params.prune ? [] : extra,
  };
}

/** The server's tagEntityTypeSchema, in its order. */
export const ENTITY_TYPES = [
  'action',
  'ticket',
  'feature',
  'epic',
  'project',
  'goal',
  'resource',
  'recurringTask',
  'decision',
] as const;

/** Entity types that take Pillars only; the server rejects a plain label on them. */
export const PILLAR_ONLY_ENTITY_TYPES = ['project', 'goal', 'resource', 'recurringTask'] as const;

const ENTITY_TYPE_HELP =
  'action, ticket, feature, epic and decision take Pillars and labels; project, goal, resource and recurringTask take Pillars only.';

const entityId = z
  .string()
  .describe('ID of the entity. A decision takes its CUID (not its D-0006 label); a goal its integer id as a string.');

const TAG_COLORS = [
  'avatar-red',
  'avatar-teal',
  'avatar-blue',
  'avatar-green',
  'avatar-yellow',
  'avatar-plum',
  'avatar-mint',
  'avatar-lightYellow',
  'avatar-lightPurple',
  'avatar-lightBlue',
  'avatar-orange',
  'avatar-lightGreen',
  'avatar-lightRed',
  'avatar-skyBlue',
  'avatar-paleGreen',
  'avatar-paleYellow',
  'avatar-lavender',
  'avatar-powderBlue',
  'avatar-lightPink',
  'avatar-lightGray',
  'brand-primary',
  'brand-success',
  'brand-warning',
  'brand-error',
  'brand-info',
];

const category = z
  .string()
  .nullable()
  .optional()
  .describe('Tag category; null means a plain label');

export const labels: Domain = {
  name: 'labels',
  description:
    'Labels and Pillars (both are tags). A tag whose category is "pillar" is a Pillar (a standing area of the workspace); any other tag is a label. Actions, tickets, features, epics and decisions (`decisions`) take Pillars and labels; projects, goals, resources and recurring tasks take Pillars only. There are global system tags and per-workspace tags. Creating or promoting a Pillar needs a workspace admin, in the app. Ticket label rules (list_rules, create_rule, delete_rule, apply_rules) add a label to tickets automatically; only owners and admins change them.',
  operations: {
    list: op({
      effect: 'read',
      summary:
        'List available tags as { globalTags, workspaceTags, allTags }. Without workspaceId, workspaceTags covers every workspace you belong to. Omit category for all categories; "pillar" for Pillars only; null for plain labels only.',
      params: z.object({
        workspaceId: workspaceId.optional(),
        category,
      }),
      run: (client, params) => client.labels.list(params),
    }),
    create: op({
      effect: 'write',
      summary: 'Create a workspace tag. Fails if a tag with the same name (slug) already exists in the workspace.',
      params: z.object({
        workspaceId,
        name: z.string().min(1).max(50),
        color: z.string().describe(`One of: ${TAG_COLORS.join(', ')}`),
        description: z.string().max(200).optional(),
        category,
      }),
      run: (client, params) => client.labels.create(params),
    }),
    set_for_entity: op({
      effect: 'write',
      summary:
        `REPLACE the full tag set (Pillars and labels together) on an entity; an empty list clears it. To add or remove one tag, call list_for_entity first and send the whole new set. Tags must be global or from the entity’s workspace. ${ENTITY_TYPE_HELP} To file a decision under a Pillar: entityType "decision" with the decision's id (decisions.create takes no tags).`,
      params: z.object({
        entityType: z.enum(ENTITY_TYPES).describe(ENTITY_TYPE_HELP),
        entityId,
        tagIds: z.array(id('Tag')),
      }),
      run: (client, params) => client.labels.setEntityTags(params),
    }),
    list_for_entity: op({
      effect: 'read',
      summary: `List the tags (Pillars and labels) on an entity. A decision's tags are read here: decisions.get returns none. ${ENTITY_TYPE_HELP}`,
      params: z.object({
        entityType: z.enum(ENTITY_TYPES).describe(ENTITY_TYPE_HELP),
        entityId,
      }),
      run: (client, params) => client.labels.listForEntity(params),
    }),
    list_rules: op({
      effect: 'read',
      summary:
        "List a workspace's ticket label rules. A rule adds its label to each ticket whose repo, epic, type or product matches, on create and when that field changes. Rules only add labels. Each rule has matchLabel: the epic or product name. Any member can read.",
      params: z.object({ workspaceId }),
      run: (client, params) => client.labels.listRules(params.workspaceId),
    }),
    create_rule: op({
      effect: 'write',
      summary:
        'Add a ticket label rule. Owners and admins only. Adding a rule that exists returns the existing one. New rules do not relabel existing tickets.',
      params: z.object({ workspaceId, kind: ruleKind, match: ruleMatch, tagId: ruleTagId }),
      run: (client, params) => asAdmin(() => client.labels.createRule(params)),
    }),
    delete_rule: op({
      effect: 'delete',
      summary: 'Delete a ticket label rule. Owners and admins only. Tickets keep the labels it added.',
      params: z.object({ id: id('Rule (from list_rules)') }),
      run: (client, params) => asAdmin(() => client.labels.deleteRule(params.id)),
    }),
    apply_rules: op({
      effect: 'delete',
      summary:
        "Make a workspace's ticket label rules match a list. Adds the missing rules and keeps the rest; safe to repeat. Deletes rules not in the list only with prune. dryRun writes nothing. Returns { added, kept, deleted, notInList }. Owners and admins only.",
      params: z.object({
        workspaceId,
        rules: z
          .array(z.object({ kind: ruleKind, match: ruleMatch, tagId: ruleTagId }))
          .max(500)
          .describe('The whole rule set you want'),
        dryRun: z.boolean().optional().describe('Show the changes and write nothing'),
        prune: z.boolean().optional().describe('Also delete rules that are not in the list'),
      }),
      run: (client, params) => applyLabelRules(client, params),
    }),
  },
};
