import { z } from 'zod';
import type { ExponentialClient } from 'exponential-sdk';
import { type Domain, id, op } from './framework.js';

const note = z
  .string()
  .optional()
  .describe('Why you made this change — one sentence. It is recorded on the row page\'s revision; a write without one reads "No reason given".');

const databaseId = id('Database');

const PROPERTY_TYPES = [
  'text',
  'number',
  'select',
  'multiSelect',
  'date',
  'checkbox',
  'url',
  'person',
  'relation',
  'createdTime',
  'lastEditedTime',
  'createdBy',
] as const;

/** What update_property may change a type to: never relation (a relation is created with its target and keeps it). */
const CHANGEABLE_TYPES = PROPERTY_TYPES.filter((t) => t !== 'relation') as unknown as readonly [
  Exclude<(typeof PROPERTY_TYPES)[number], 'relation'>,
  ...Exclude<(typeof PROPERTY_TYPES)[number], 'relation'>[],
];

const RELATION_TARGET_KINDS = ['ROW', 'TICKET', 'PROJECT', 'FEATURE', 'GOAL', 'KEY_RESULT', 'PAGE'] as const;

const relationInput = z
  .object({
    targetKind: z
      .enum(RELATION_TARGET_KINDS)
      .describe('ROW relates rows of a database (name it in targetDatabaseId); the others point at native Tickets, Projects, Features, Goals, Key results or Pages'),
    targetDatabaseId: z
      .string()
      .optional()
      .describe('ROW only: the related database (same workspace). A relation to another database is two-way: its reverse column is added there'),
    many: z.boolean().optional().describe('Whether a cell holds several targets (default true)'),
  })
  .describe('relation only: what the property points at');

const optionInput = z.object({
  id: z.string().optional().describe('Pass to rename or recolour an existing option; omit for a new one'),
  name: z.string().min(1),
  color: z
    .enum(['gray', 'red', 'pink', 'grape', 'violet', 'indigo', 'blue', 'cyan', 'teal', 'green', 'lime', 'yellow', 'orange'])
    .optional()
    .describe('Palette name; defaults to the next free colour'),
});

const filterInput = z.object({
  propertyId: z.string().describe('Property ID (not name)'),
  op: z.enum(['eq', 'neq', 'contains', 'isEmpty', 'isNotEmpty', 'gt', 'lt', 'before', 'after', 'anyOf']),
  value: z
    .unknown()
    .optional()
    .describe('Checked like a written value: a select by option name or id; anyOf a list; gt/lt a number; before/after an ISO date'),
});

const viewSettings = {
  sort: z.object({ propertyId: z.string(), direction: z.enum(['asc', 'desc']) }).optional(),
  filters: z.array(filterInput).default([]),
  hiddenPropertyIds: z.array(z.string()).default([]),
  propertyOrder: z.array(z.string()).default([]).describe('Column order by property ID; unlisted properties follow in definition order'),
};

const viewInput = z
  .object(viewSettings)
  .describe('Whole view settings: { sort?, filters, hiddenPropertyIds, propertyOrder }. Every property it names must exist (by ID).');

/** Settings for a new view: any subset, the rest empty (or copied with copyFrom). */
const viewPatchInput = z
  .object({
    sort: viewSettings.sort,
    filters: z.array(filterInput).optional(),
    hiddenPropertyIds: z.array(z.string()).optional(),
    propertyOrder: z.array(z.string()).optional(),
  })
  .describe('View settings by property ID: { sort?, filters?, hiddenPropertyIds?, propertyOrder? }.');

const viewId = z.string().describe('A view ID from the database\'s views (get)');

/** Append a marker line to the end of a page body. */
async function appendMarker(
  client: ExponentialClient,
  pageId: string,
  marker: string,
  note: string,
): Promise<void> {
  const page = await client.pages.get(pageId);
  const body = page.body?.trimEnd();
  await client.pages.update({
    id: pageId,
    body: body ? `${body}\n\n${marker}` : marker,
    baseVersion: page.docVersion,
    note,
  });
}

/**
 * Cell values: the one place agents get this wrong, so the description spells
 * out the typing rules the server enforces.
 */
const values = z
  .record(z.unknown())
  .describe(
    'Cell values keyed by property NAME or ID. Each value is typed by its property and a wrong one is refused naming the property: ' +
      'title/text/url → string; number → number (or numeric string); select → an option NAME or id (not free text — add the option first with update_property); ' +
      'multiSelect → list of option names/ids (or comma-separated string); date → ISO 8601 string; checkbox → boolean or "yes"/"no"; ' +
      'person → user ID or list of them; relation → list of target IDs (find them with search_targets), replacing the cell. null clears a cell. The title property\'s value becomes the row page\'s title. ' +
      'createdTime/lastEditedTime/createdBy are read-only.',
  );

export const databases: Domain = {
  name: 'databases',
  description:
    'Databases: typed tables inside pages (ADR-0078). A database is a block in a page body, owned by that page; each row is a page of its own — read its prose and history with the `pages` tool (`get` on the row ID shows its property header). ' +
    'WRITES ARE TYPED: every value is checked against its property\'s type and a bad value is refused with the property named — read the database first (`get`) to learn the property names, types and select options. ' +
    'Reading the holding page with `pages.get` shows the table; use this tool to write, or to read rows as data. ' +
    'NAMED VIEWS: a database has one or more views (own filters, sort, hidden columns, order); each block on the holding page shows one. ' +
    'A block is a marker line in the page body: `<!-- database:<id> -->` shows the first view, `<!-- database:<id> view:<viewId> -->` a named one — so the same database can appear several times, filtered differently. ' +
    'Not a work tracker: never put tasks, tickets or projects in a database — those have their own tools.',
  operations: {
    create: op({
      effect: 'write',
      summary:
        'Create a database on a page with a title property, and (by default) place its block at the end of the page body. Then add properties and rows.',
      params: z.object({
        pageId: id('Page').describe('The page that will hold it; you need edit access'),
        name: z.string().min(1).describe('e.g. "Metrics"'),
        place: z
          .boolean()
          .optional()
          .describe('Default true: append the marker line to the page body so the page shows the table. False returns the marker for you to place.'),
        note,
      }),
      run: async (client, { pageId, name, place, note: why }) => {
        const database = await client.databases.create({ pageId, name });
        if (place === false || !database.marker) return { ...database, placed: false };
        await appendMarker(client, pageId, database.marker, why ?? `Add the ${database.name} database`);
        return { ...database, placed: true };
      },
    }),
    get: op({
      effect: 'read',
      summary: 'One database: its properties (names, types, select options with ids), named views (views[0] is the default), row count and holding page. Read this before writing rows.',
      params: z.object({ id: databaseId }),
      run: (client, { id }) => client.databases.get(id),
    }),
    list: op({
      effect: 'read',
      summary: 'The databases a page holds, detached ones included (detachedAt set: the block is out of the body; rows wait 30 days for the purge).',
      params: z.object({ pageId: id('Page') }),
      run: (client, { pageId }) => client.databases.list(pageId),
    }),
    update: op({
      effect: 'write',
      summary: 'Rename a database. (view still replaces the FIRST view whole for one release — prefer update_view.)',
      params: z.object({ id: databaseId, name: z.string().min(1).optional(), view: viewInput.optional() }),
      run: (client, params) => client.databases.update(params),
    }),
    delete: op({
      effect: 'delete',
      summary: 'Delete a database and every row with it (the rows are pages). Removing the block from the page only detaches; this is the delete.',
      params: z.object({ id: databaseId }),
      run: (client, { id }) => client.databases.delete(id),
    }),

    add_view: op({
      effect: 'write',
      summary:
        'Add a named view, last: settings by property ID (or copyFrom another view). Returns the view and its marker. place: true appends a block showing it to the end of the holding page; otherwise put the marker in the page body yourself (pages update).',
      params: z.object({
        id: databaseId,
        name: z.string().min(1).describe('e.g. "Sinks"'),
        layout: z.enum(['table']).optional().describe('table (board and gallery arrive later)'),
        copyFrom: viewId.optional().describe('Start from this view\'s settings'),
        view: viewPatchInput.optional(),
        place: z.boolean().optional().describe('Default false: true appends the view\'s block to the holding page body'),
        note,
      }),
      run: async (client, { place, note: why, ...input }) => {
        const result = await client.databases.views.add(input);
        if (!place) return { ...result, placed: false };
        await appendMarker(client, result.database.pageId, result.marker, why ?? `Show the ${result.view.name} view of ${result.database.name}`);
        return { ...result, placed: true };
      },
    }),

    update_view: op({
      effect: 'write',
      summary:
        'Change ONE view: name, or any settings by property ID. Fields you leave out keep their value (this is a patch); sort: null clears the sort. Other views are untouched.',
      params: z.object({
        id: databaseId,
        viewId,
        patch: z.object({
          name: z.string().min(1).optional(),
          sort: viewSettings.sort.unwrap().nullable().optional(),
          filters: z.array(filterInput).optional().describe('Replaces the view\'s filters'),
          hiddenPropertyIds: z.array(z.string()).optional(),
          propertyOrder: z.array(z.string()).optional(),
        }),
      }),
      run: (client, params) => client.databases.views.update(params),
    }),
    remove_view: op({
      effect: 'delete',
      summary: 'Remove a view. Blocks whose marker names it show the first view from then on (their markers are not rewritten). The last view cannot be removed.',
      params: z.object({ id: databaseId, viewId }),
      run: (client, { id, viewId: view }) => client.databases.views.remove(id, view),
    }),
    reorder_views: op({
      effect: 'write',
      summary: 'Set the view order; viewIds must name every view exactly once. The first view is what a marker without a view shows.',
      params: z.object({ id: databaseId, viewIds: z.array(z.string()).min(1) }),
      run: (client, { id, viewIds }) => client.databases.views.reorder(id, viewIds),
    }),

    add_property: op({
      effect: 'write',
      summary: `Add a property (column). Types: ${PROPERTY_TYPES.join(', ')}. title exists from creation. Select options get stable ids. A relation needs relation: { targetKind, targetDatabaseId? (ROW), many? }; write its cells as lists of target IDs from search_targets. Returns { property, reverse } (reverse: the column a two-way relation added to the other database, or null); call get for the whole schema.`,
      params: z.object({
        id: databaseId,
        name: z.string().min(1),
        type: z.enum(PROPERTY_TYPES),
        description: z.string().optional(),
        options: z.array(optionInput).optional().describe('select/multiSelect only'),
        relation: relationInput.optional(),
      }),
      run: (client, params) => client.databases.addProperty(params),
    }),
    update_property: op({
      effect: 'write',
      summary:
        'Rename, retype, describe or re-option a property. Ids stay, no row is rewritten. options replaces the whole list: include existing options with their id to keep them, leave one out to remove it. Returns { property }: only the changed property.',
      params: z.object({
        id: databaseId,
        propertyId: z.string().describe('Property ID or its (unique) name'),
        name: z.string().min(1).optional(),
        description: z.string().nullable().optional().describe('null clears it'),
        type: z.enum(CHANGEABLE_TYPES).optional().describe('Not for the title property, and never to or from relation'),
        options: z.array(optionInput).optional(),
      }),
      run: (client, params) => client.databases.updateProperty(params),
    }),
    search_targets: op({
      effect: 'read',
      summary:
        'What a relation cell may hold: rows of the related database, or Tickets/Projects/Features/Goals/Key results/Pages of the workspace, matching query by title. Returns { kind, id, title, href? }; write the ids into the cell as a list.',
      params: z.object({
        id: databaseId,
        propertyId: z.string().describe('The relation property, by ID or name'),
        query: z.string().max(200).optional().describe('Title search; empty lists the first ones'),
        limit: z.number().int().min(1).max(50).optional().describe('Default 20, max 50'),
      }),
      run: (client, { id, propertyId, query, limit }) =>
        client.databases.searchTargets(id, propertyId, {
          ...(query !== undefined ? { query } : {}),
          ...(limit !== undefined ? { limit } : {}),
        }),
    }),
    remove_property: op({
      effect: 'delete',
      summary: 'Remove a property from the schema and view (never the title). Row values under it stay until each row is next written. Returns { property, reverse }: the removed property, and for a two-way relation the reverse column removed with it.',
      params: z.object({ id: databaseId, propertyId: z.string().describe('Property ID or name') }),
      run: (client, { id, propertyId }) => client.databases.removeProperty(id, propertyId),
    }),
    reorder_properties: op({
      effect: 'write',
      summary: 'Set the column order; propertyIds must name every property exactly once.',
      params: z.object({ id: databaseId, propertyIds: z.array(z.string()).min(1) }),
      run: (client, { id, propertyIds }) => client.databases.reorderProperties(id, propertyIds),
    }),

    list_rows: op({
      effect: 'read',
      summary:
        'Rows with their typed values (keyed by property ID; select values are option ids — map them with get), through a named view (viewId, else the first) or view settings you pass. Paged: pass nextCursor back as cursor. columns = visible property ids in order.',
      params: z.object({
        id: databaseId,
        viewId: viewId.optional().describe('Read through this view; default (or a deleted view) is the first. Ignored when view is passed.'),
        view: viewInput.optional().describe('Settings to read through instead of any saved view. Wins over viewId when both are passed.'),
        limit: z.number().int().min(1).max(200).optional().describe('Default 50'),
        cursor: z.string().optional(),
      }),
      run: (client, { id, ...options }) => client.databases.listRows(id, options),
    }),
    add_row: op({
      effect: 'write',
      summary: 'Add a row with typed values (see values). It becomes a page placed where the holding page is; the title property is its title.',
      params: z.object({ id: databaseId, values: values.optional(), note }),
      run: (client, { id, values: v, note: why }) => client.databases.createRow(id, v ?? {}, { note: why }),
    }),
    update_row: op({
      effect: 'write',
      summary: 'Write some of a row\'s cells (see values). Cells you do not name are kept; null clears one. Recorded as a revision on the row page.',
      params: z.object({ rowId: id('Row page'), values, note }),
      run: (client, { rowId, values: v, note: why }) => client.databases.updateRow(rowId, v, { note: why }),
    }),
    delete_row: op({
      effect: 'delete',
      summary: 'Delete a row: the page and its search chunks.',
      params: z.object({ rowId: id('Row page') }),
      run: (client, { rowId }) => client.databases.deleteRow(rowId),
    }),
  },
};
