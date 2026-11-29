import { z } from 'zod';
import type { ExponentialClient } from 'exponential-sdk';
import { type Domain, date, id, op, workspaceId } from './framework.js';

const probability = z.number().int().min(0).max(100);
const value = z.number().min(0);

const pipelineId = z
  .string()
  .optional()
  .describe('Pipeline ID (see list_pipelines). Omit for the workspace’s default pipeline (the oldest one not retired)');

/**
 * The server does not check that a stage belongs to the pipeline a deal is
 * filed on, so reject a stage from another board before it lands there.
 */
async function assertStageOnPipeline(
  client: ExponentialClient,
  workspaceId: string,
  pipelineId: string,
  stageId: string
): Promise<void> {
  const stages = await client.pipelines.getStages(workspaceId, pipelineId);
  if (stages.some((stage) => stage.id === stageId)) return;
  const available = stages.map((stage) => `"${stage.name}" (${stage.id})`).join(', ');
  throw new Error(
    `Stage ${stageId} is not on pipeline ${pipelineId}. Its stages: ${available || '(none)'}`
  );
}

export const deals: Domain = {
  name: 'deals',
  description:
    'CRM deals moving through a workspace’s sales pipelines and their stages. A workspace may have several pipelines (list_pipelines); every operation that takes an optional pipelineId uses the default pipeline (the oldest one not retired) when it is omitted. Deals link to people in `contacts` and companies in `organizations`.',
  operations: {
    list_pipelines: op({
      effect: 'read',
      summary:
        'List every pipeline in the workspace you can view, oldest first, with its stages — including retired ones (status CANCELLED or COMPLETED). The first one not retired is the default.',
      params: z.object({ workspaceId }),
      run: (client, { workspaceId }) => client.pipelines.list(workspaceId),
    }),
    create_pipeline: op({
      effect: 'write',
      summary: 'Create a pipeline with the default stages (Lead, Qualified, Proposal, Negotiation, Won, Lost).',
      params: z.object({ workspaceId, name: z.string().min(1).describe('Pipeline name') }),
      run: (client, { workspaceId, name }) => client.pipelines.create(workspaceId, name),
    }),
    pipeline: op({
      effect: 'read',
      summary: 'Get a pipeline with its stages, or null if there is none you can access.',
      params: z.object({ workspaceId, pipelineId }),
      run: (client, { workspaceId, pipelineId }) => client.pipelines.get(workspaceId, pipelineId),
    }),
    stages: op({
      effect: 'read',
      summary: 'List a pipeline’s stages in order, with deal counts. Use a stage ID for create/move.',
      params: z.object({ workspaceId, pipelineId }),
      run: (client, { workspaceId, pipelineId }) => client.pipelines.getStages(workspaceId, pipelineId),
    }),
    list: op({
      effect: 'read',
      summary: 'List every deal on a pipeline (unpaginated), ordered by position within stage.',
      params: z.object({ workspaceId, pipelineId }),
      run: (client, { workspaceId, pipelineId }) => client.pipelines.listDeals(workspaceId, pipelineId),
    }),
    get: op({
      effect: 'read',
      summary: 'Get one deal with its stage, contact, organization, assignee and latest 50 activities.',
      params: z.object({ id: id('Deal') }),
      run: (client, { id }) => client.pipelines.getDeal(id),
    }),
    create: op({
      effect: 'write',
      summary:
        'Create a deal at the end of a stage. With pipelineId the stage must be one of that pipeline’s stages. Logs a CREATED activity.',
      params: z.object({
        workspaceId,
        pipelineId,
        stageId: id('Pipeline stage'),
        title: z.string(),
        description: z.string().optional(),
        value: value.optional(),
        currency: z.string().optional().describe('ISO currency code; default USD'),
        probability: probability.optional().describe('Win probability, 0–100'),
        expectedCloseDate: date('Expected close date').optional(),
        contactId: id('Contact').optional(),
        organizationId: id('Organization').optional(),
        assignedToId: id('User').optional(),
      }),
      run: async (client, params) => {
        if (params.pipelineId !== undefined) {
          await assertStageOnPipeline(client, params.workspaceId, params.pipelineId, params.stageId);
        }
        return client.pipelines.createDeal(params);
      },
    }),
    update: op({
      effect: 'write',
      summary:
        'Update a deal’s fields (not its stage or pipeline — use move). Only the fields you pass change; a value change is logged as an activity.',
      params: z.object({
        id: id('Deal'),
        title: z.string().optional(),
        description: z.string().nullable().optional().describe('null to clear'),
        value: value.nullable().optional().describe('null to clear'),
        currency: z.string().optional(),
        probability: probability.nullable().optional().describe('Win probability, 0–100 (null to clear)'),
        expectedCloseDate: date('Expected close date').nullable().optional().describe('ISO 8601 date or datetime (null to clear)'),
        contactId: z.string().nullable().optional().describe('Contact ID (null to clear)'),
        organizationId: z.string().nullable().optional().describe('Organization ID (null to clear)'),
        assignedToId: z.string().nullable().optional().describe('User ID (null to clear)'),
      }),
      run: (client, params) => client.pipelines.updateDeal(params),
    }),
    move: op({
      effect: 'write',
      summary:
        'Move a deal to a stage and position, or with pipelineId to another pipeline. Without pipelineId the deal stays on its pipeline and the stage must be one of its stages. Entering a won/lost stage sets closedAt (leaving one clears it); a stage change is logged. Other deals are not re-ordered.',
      params: z.object({
        id: id('Deal'),
        stageId: id('Target pipeline stage'),
        stageOrder: z.number().int().min(0).describe('0-based position within the target stage'),
        pipelineId: z
          .string()
          .optional()
          .describe('Move the deal to this pipeline (see list_pipelines); stageId must be one of its stages. Omit to keep the deal on its pipeline'),
      }),
      run: async (client, { pipelineId, ...move }) => {
        if (pipelineId === undefined) return client.pipelines.moveDeal(move);
        const deal = await client.pipelines.getDeal(move.id);
        await assertStageOnPipeline(client, deal.workspaceId, pipelineId, move.stageId);
        return client.pipelines.moveDeal({ ...move, pipelineId });
      },
    }),
    delete: op({
      effect: 'delete',
      summary: 'Delete a deal permanently, with its activity history.',
      params: z.object({ id: id('Deal') }),
      run: (client, { id }) => client.pipelines.deleteDeal(id),
    }),
  },
};
