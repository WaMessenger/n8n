import type { MigrationContext, ReversibleMigration } from '../migration-types';

export class CreateProjectRoleHistoryTable1762706000000 implements ReversibleMigration {
	name = 'CreateProjectRoleHistoryTable1762706000000';

	async up({ schemaBuilder: { createTable, createIndex, column } }: MigrationContext) {
		await createTable('project_role_history').withColumns(
			column('id').varchar(36).primary.notNull.default('uuid_generate_v4()'),
			column('project_id').varchar(36).notNull,
			column('user_id').varchar(36).notNull,
			column('original_role_slug').varchar(255).notNull,
			column('downgraded_at').timestampNoTimezone().notNull.default('CURRENT_TIMESTAMP'),
			column('restored_at').timestampNoTimezone(),
		).withTimestamps;

		// Create indexes for better performance
		await createIndex(
			'project_role_history',
			['project_id', 'user_id'],
			false,
			'IDX_project_role_history_project_user',
		);

		await createIndex(
			'project_role_history',
			['restored_at'],
			false,
			'IDX_project_role_history_restored',
		);
	}

	async down({ schemaBuilder: { dropTable } }: MigrationContext) {
		await dropTable('project_role_history');
	}
}
