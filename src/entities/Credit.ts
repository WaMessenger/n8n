import { Column, Entity, Index, PrimaryGeneratedColumn } from '@n8n/typeorm';
import { WithTimestamps } from './abstract-entity';

@Entity()
export class Credit extends WithTimestamps {
	@PrimaryGeneratedColumn()
	id: number;

	@Column('float', { default: 0 })
	credit: number;

	@Column('float', { default: 0 })
	usedCredit: number;

	@Column('datetime')
	startDate: Date;

	@Column('datetime')
	endDate: Date;

	@Column('varchar', { length: 255 })
	@Index()
	projectId: string;

	@Column('boolean', { default: true })
	isActive: boolean;
}
