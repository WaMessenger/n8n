import type { MigrationContext, ReversibleMigration } from '../migration-types';

export class CreateCreditTable1762701298000 implements ReversibleMigration {
	name = 'CreateCreditTable1762701298000';

	async up({ schemaBuilder: { createTable, column } }: MigrationContext) {
		await createTable('credit')
			.withColumns(
				column('id').int.primary.autoGenerate.notNull,
				column('credit').double.notNull.default(0),
				column('usedCredit').double.notNull.default(0),
				column('startDate').timestampNoTimezone().notNull,
				column('endDate').timestampNoTimezone().notNull,
				column('projectId').varchar(255).notNull,
				column('isActive').bool.notNull.default(true),
			)
			.withIndexOn('projectId')
			.withTimestamps;
	}

	async down({ schemaBuilder: { dropTable } }: MigrationContext) {
		await dropTable('credit');
	}
}
