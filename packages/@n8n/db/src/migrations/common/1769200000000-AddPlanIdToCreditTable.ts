import type { MigrationContext, ReversibleMigration } from '../migration-types';

const table = 'credit';

export class AddPlanIdToCreditTable1769200000000 implements ReversibleMigration {
	async up({ schemaBuilder: { addColumns, column } }: MigrationContext) {
		await addColumns(table, [column('planId').int]);
	}

	async down({ schemaBuilder: { dropColumns } }: MigrationContext) {
		await dropColumns(table, ['planId']);
	}
}
