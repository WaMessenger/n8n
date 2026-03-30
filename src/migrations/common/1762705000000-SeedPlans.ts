import type { MigrationContext, IrreversibleMigration } from '../migration-types';

export class SeedPlans1762705000000 implements IrreversibleMigration {
	name = 'SeedPlans1762705000000';

	async up({ escape, runQuery }: MigrationContext) {
		const planTable = escape.tableName('plan');
		const nameCol = escape.columnName('name');
		const creditCol = escape.columnName('credit');
		const cycleCol = escape.columnName('cycle');
		const descriptionCol = escape.columnName('description');
		const isActiveCol = escape.columnName('isActive');
		const createdAtCol = escape.columnName('createdAt');
		const updatedAtCol = escape.columnName('updatedAt');

		const now = new Date().toISOString();

		const queries = [
			`INSERT INTO ${planTable} (${nameCol}, ${creditCol}, ${cycleCol}, ${descriptionCol}, ${isActiveCol}, ${createdAtCol}, ${updatedAtCol}) VALUES ('Basic Plan', 100, 30, 'Basic plan with 100 credits per month', true, '${now}', '${now}')`,
			`INSERT INTO ${planTable} (${nameCol}, ${creditCol}, ${cycleCol}, ${descriptionCol}, ${isActiveCol}, ${createdAtCol}, ${updatedAtCol}) VALUES ('Pro Plan', 500, 30, 'Professional plan with 500 credits per month', true, '${now}', '${now}')`,
			`INSERT INTO ${planTable} (${nameCol}, ${creditCol}, ${cycleCol}, ${descriptionCol}, ${isActiveCol}, ${createdAtCol}, ${updatedAtCol}) VALUES ('Enterprise Plan', 2000, 30, 'Enterprise plan with 2000 credits per month', true, '${now}', '${now}')`,
		];

		for (const query of queries) {
			await runQuery(query);
		}
	}
}