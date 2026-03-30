import { Service } from '@n8n/di';
import { DataSource, Repository } from '@n8n/typeorm';
import { Plan } from '../entities/Plan';

@Service()
export class PlanRepository extends Repository<Plan> {
	constructor(dataSource: DataSource) {
		super(Plan, dataSource.manager);
	}

	async findByName(name: string): Promise<Plan | null> {
		return await this.findOne({
			where: { name },
		});
	}

	async findAll(): Promise<Plan[]> {
		return await this.find({
			order: { createdAt: 'DESC' },
		});
	}
}
