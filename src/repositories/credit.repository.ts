import { Service } from '@n8n/di';
import { DataSource, Repository } from '@n8n/typeorm';
import { Credit } from '../entities/Credit';

@Service()
export class CreditRepository extends Repository<Credit> {
	constructor(dataSource: DataSource) {
		super(Credit, dataSource.manager);
	}

	async findActiveByProjectId(projectId: string): Promise<Credit | null> {
		return await this.findOne({
			where: { projectId, isActive: true },
			order: { endDate: 'DESC' },
		});
	}

	async findAllByProjectId(projectId: string): Promise<Credit[]> {
		return await this.find({
			where: { projectId },
			order: { createdAt: 'DESC' },
		});
	}
}
