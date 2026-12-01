import { relations } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import {
	boolean,
	date,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar
} from 'drizzle-orm/pg-core';

/**
 * Column naming: JS keys are camelCase (what better-auth's Drizzle adapter
 * matches on), DB column names are snake_case (project convention). Drizzle
 * keeps these independent, e.g. `emailVerified: boolean('email_verified')`.
 */

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const groupMemberRoleEnum = pgEnum('group_member_role', ['owner', 'moderator', 'member']);

export const taskPriorityEnum = pgEnum('task_priority', ['low', 'medium', 'high', 'critical']);

export const taskTypeEnum = pgEnum('task_type', ['mandatory', 'optional', 'desirable']);

/** Work nature — distinct from `type` (mandatory/optional/desirable). */
export const taskKindEnum = pgEnum('task_kind', ['error', 'improvement']);

export const taskStatusEnum = pgEnum('task_status', [
	'not_started',
	'in_progress',
	'stand_by',
	'pending_validation',
	'done',
	'cancelled'
]);

export const taskExecutionEndReasonEnum = pgEnum('task_execution_end_reason', [
	'paused',
	'completed',
	'auto_closed'
]);

// Mirrors Cloudinary's own resource_type — required to call the destroy API later.
export const fileResourceTypeEnum = pgEnum('file_resource_type', ['image', 'video', 'raw']);

export const recurrenceFrequencyEnum = pgEnum('recurrence_frequency', [
	'daily',
	'weekly',
	'monthly'
]);

/** How task.dueDate is derived from the occurrence (spawn) date. */
export const recurrenceDueOffsetModeEnum = pgEnum('recurrence_due_offset_mode', [
	'same_day',
	'after_days',
	'after_business_days'
]);

// ---------------------------------------------------------------------------
// Auth (better-auth core schema — user/session/account/verification)
// https://www.better-auth.com/docs/concepts/database#core-schema
// ---------------------------------------------------------------------------

export const user = pgTable(
	'user',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		name: varchar('name', { length: 60 }),
		email: varchar('email', { length: 60 }).notNull().unique(),
		emailVerified: boolean('email_verified').notNull().default(false),
		image: text('image'),
		isActive: boolean('is_active').notNull().default(true),
		/** Platform admin — create groups; set manually in DB (typically one user). */
		isSystemAdmin: boolean('is_system_admin').notNull().default(false),
		/**
		 * Id do usuário no Plexus PMI (`ownerId` nos gantts).
		 * Somente system admin pode definir (governança).
		 */
		plexusUserId: integer('plexus_user_id'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		uniqueIndex('user_plexus_user_id_uidx')
			.on(t.plexusUserId)
			.where(sql`${t.plexusUserId} is not null`)
	]
);

/**
 * Per-user business hours — cron pauses open executions outside this window.
 * `workDays` uses ISO weekdays: 1=Monday … 7=Sunday.
 * Times are local to `timezone` as `HH:mm` (24h).
 */
export const userWorkSchedule = pgTable('user_work_schedule', {
	userId: uuid('user_id')
		.primaryKey()
		.references(() => user.id, { onDelete: 'cascade' }),
	enabled: boolean('enabled').notNull().default(true),
	timezone: varchar('timezone', { length: 64 }).notNull().default('America/Sao_Paulo'),
	workDays: jsonb('work_days').$type<number[]>().notNull().default([1, 2, 3, 4, 5]),
	startTime: varchar('start_time', { length: 5 }).notNull().default('08:00'),
	endTime: varchar('end_time', { length: 5 }).notNull().default('18:00'),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const session = pgTable('session', {
	id: uuid('id').defaultRandom().primaryKey(),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
	token: text('token').notNull().unique(),
	ipAddress: text('ip_address'),
	userAgent: text('user_agent'),
	userId: uuid('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const account = pgTable('account', {
	id: uuid('id').defaultRandom().primaryKey(),
	accountId: text('account_id').notNull(),
	providerId: text('provider_id').notNull(),
	// better-auth 1.7's sign-in lookup matches on this alongside providerId —
	// 'local:<providerId>' for password auth, 'local:oauth:<providerId>' for
	// OAuth. Missing this column makes every credential sign-in fail silently.
	issuer: text('issuer').notNull(),
	userId: uuid('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	accessToken: text('access_token'),
	refreshToken: text('refresh_token'),
	idToken: text('id_token'),
	accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
	refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
	scope: text('scope'),
	password: text('password'),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const verification = pgTable('verification', {
	id: uuid('id').defaultRandom().primaryKey(),
	identifier: text('identifier').notNull(),
	value: text('value').notNull(),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow()
});

// ---------------------------------------------------------------------------
// Domain — groups & membership
// ---------------------------------------------------------------------------

export const group = pgTable('group', {
	id: uuid('id').defaultRandom().primaryKey(),
	name: varchar('name', { length: 255 }).notNull(),
	isActive: boolean('is_active').notNull().default(true),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const invite = pgTable('invite', {
	id: uuid('id').defaultRandom().primaryKey(),
	groupId: uuid('group_id')
		.notNull()
		.references(() => group.id, { onDelete: 'cascade' }),
	email: varchar('email', { length: 60 }).notNull(),
	role: groupMemberRoleEnum('role').notNull().default('member'),
	token: text('token').notNull().unique(),
	invitedBy: uuid('invited_by')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
	acceptedAt: timestamp('accepted_at', { withTimezone: true }),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

export const groupMember = pgTable(
	'group_member',
	{
		groupId: uuid('group_id')
			.notNull()
			.references(() => group.id, { onDelete: 'cascade' }),
		memberId: uuid('member_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		role: groupMemberRoleEnum('role').notNull().default('member'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [primaryKey({ columns: [t.groupId, t.memberId] })]
);

/**
 * Personal MCP / agent API keys. Plaintext secret is shown once at creation;
 * only the SHA-256 hash is stored. Each key is bound to one group + scopes.
 */
export const mcpAccessKey = pgTable('mcp_access_key', {
	id: uuid('id').defaultRandom().primaryKey(),
	userId: uuid('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	groupId: uuid('group_id')
		.notNull()
		.references(() => group.id, { onDelete: 'cascade' }),
	name: varchar('name', { length: 80 }).notNull(),
	/** Public prefix for UI lists, e.g. `spk_a1b2c3d4`. */
	keyPrefix: varchar('key_prefix', { length: 16 }).notNull(),
	keyHash: text('key_hash').notNull().unique(),
	scopes: jsonb('scopes').$type<string[]>().notNull().default([]),
	lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
	revokedAt: timestamp('revoked_at', { withTimezone: true }),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

// ---------------------------------------------------------------------------
// Domain — projects & tasks
// ---------------------------------------------------------------------------

export const project = pgTable(
	'project',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		name: varchar('name', { length: 255 }).notNull(),
		description: text('description'),
		/** Cloudinary URL for the project icon (catalog sticker photo). */
		image: text('image'),
		isActive: boolean('is_active').notNull().default(true),
		groupId: uuid('group_id')
			.notNull()
			.references(() => group.id, { onDelete: 'cascade' }),
		/** External project id in Plexus PMI (`scopeId` when scopeType=PROJECT). */
		plexusProjectId: varchar('plexus_project_id', { length: 64 }),
		/**
		 * topicCode da task de execução no Plexus — cada task Spark vira um gantt
		 * sob essa task-pai (`POST /service/v1/ganttitems` com scope + topicCode).
		 */
		plexusTopicCode: varchar('plexus_topic_code', { length: 64 }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [
		uniqueIndex('project_plexus_project_id_uidx')
			.on(t.plexusProjectId)
			.where(sql`${t.plexusProjectId} is not null`)
	]
);

/**
 * Release/version of a project (V1, V2…). Holds roadmap phase dates.
 * Every project gets a V1 on create; tasks point at a version.
 */
export const projectVersion = pgTable(
	'project_version',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		projectId: uuid('project_id')
			.notNull()
			.references(() => project.id, { onDelete: 'cascade' }),
		/** Display label, e.g. V1 / V2. */
		label: varchar('label', { length: 32 }).notNull(),
		/** Short human title for the release (shown on calendar / badges). */
		title: varchar('title', { length: 255 }),
		description: text('description'),
		sortOrder: integer('sort_order').notNull().default(1),
		/** When false, tasks in this version do not sync gantts to Plexus. */
		plexusSyncEnabled: boolean('plexus_sync_enabled').notNull().default(true),
		implementationStart: date('implementation_start'),
		implementationEnd: date('implementation_end'),
		assistedOpsStart: date('assisted_ops_start'),
		assistedOpsEnd: date('assisted_ops_end'),
		performanceStart: date('performance_start'),
		performanceEnd: date('performance_end'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [uniqueIndex('project_version_project_label_uidx').on(t.projectId, t.label)]
);

/**
 * Recurring task template — materializes concrete `task` rows.
 * Editing the template only affects future generations.
 */
export const taskRecurrence = pgTable('task_recurrence', {
	id: uuid('id').defaultRandom().primaryKey(),
	projectId: uuid('project_id')
		.notNull()
		.references(() => project.id, { onDelete: 'cascade' }),
	title: varchar('title', { length: 255 }).notNull(),
	description: text('description'),
	priority: taskPriorityEnum('priority').notNull(),
	type: taskTypeEnum('type').notNull(),
	kind: taskKindEnum('kind').notNull().default('improvement'),
	ownerId: uuid('owner_id').references(() => user.id, { onDelete: 'set null' }),
	createdBy: uuid('created_by')
		.notNull()
		.references(() => user.id, { onDelete: 'restrict' }),
	frequency: recurrenceFrequencyEnum('frequency').notNull(),
	/** Daily: skip Sat/Sun when true. */
	weekdaysOnly: boolean('weekdays_only').notNull().default(false),
	/** Weekly: ISO weekdays 1=Mon … 7=Sun. */
	weekDays: jsonb('week_days').$type<number[]>().notNull().default([]),
	/** Monthly: day of month 1–31 (clamped to last day of month). */
	dayOfMonth: integer('day_of_month'),
	timezone: varchar('timezone', { length: 64 }).notNull().default('America/Sao_Paulo'),
	enabled: boolean('enabled').notNull().default(true),
	/**
	 * Next occurrence date (YYYY-MM-DD) to materialize — when the task is spawned.
	 * Task deadline is derived via dueOffset*.
	 */
	nextDueDate: date('next_due_date').notNull(),
	/** Relative deadline from the occurrence date. */
	dueOffsetMode: recurrenceDueOffsetModeEnum('due_offset_mode').notNull().default('same_day'),
	/** Used when mode is after_days / after_business_days (1–90). */
	dueOffsetDays: integer('due_offset_days').notNull().default(0),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

export const task = pgTable('task', {
	id: uuid('id').defaultRandom().primaryKey(),
	title: varchar('title', { length: 255 }).notNull(),
	description: text('description'),
	projectId: uuid('project_id')
		.notNull()
		.references(() => project.id, { onDelete: 'cascade' }),
	projectVersionId: uuid('project_version_id')
		.notNull()
		.references(() => projectVersion.id, { onDelete: 'restrict' }),
	dueDate: date('due_date'),
	priority: taskPriorityEnum('priority').notNull(),
	type: taskTypeEnum('type').notNull(),
	kind: taskKindEnum('kind').notNull().default('improvement'),
	status: taskStatusEnum('status').notNull().default('not_started'),
	/** Set when status becomes `done`; cleared if the task leaves done. */
	finishedAt: timestamp('finished_at', { withTimezone: true }),
	// Assignee — nullable: a task can sit unclaimed until someone picks it up.
	ownerId: uuid('owner_id').references(() => user.id, { onDelete: 'set null' }),
	createdBy: uuid('created_by')
		.notNull()
		.references(() => user.id, { onDelete: 'restrict' }),
	/** When set, this task was generated from a recurrence template. */
	recurrenceId: uuid('recurrence_id').references(() => taskRecurrence.id, {
		onDelete: 'set null'
	}),
	/** Due date slot this occurrence was generated for (dedupe key with recurrenceId). */
	recurrenceOccurrenceDate: date('recurrence_occurrence_date'),
	/** Id do gantt item no Plexus após sync (null = ainda não enviado). */
	plexusGanttItemId: integer('plexus_gantt_item_id'),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, (t) => [
	index('task_project_created_idx').on(t.projectId, t.createdAt),
	index('task_status_created_idx').on(t.status, t.createdAt)
]);

export const file = pgTable('file', {
	id: uuid('id').defaultRandom().primaryKey(),
	name: text('name').notNull(),
	size: integer('size').notNull(),
	assetUrl: text('asset_url').notNull(),
	// Cloudinary's own identifiers — needed to call the destroy API on delete.
	cloudinaryPublicId: text('cloudinary_public_id').notNull(),
	resourceType: fileResourceTypeEnum('resource_type').notNull(),
	taskId: uuid('task_id')
		.notNull()
		.references(() => task.id, { onDelete: 'cascade' }),
	uploadedBy: uuid('uploaded_by')
		.notNull()
		.references(() => user.id, { onDelete: 'restrict' }),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
}, (t) => [index('file_task_id_idx').on(t.taskId)]);

/** Timed work intervals on a task — open rows have `endedAt` null. */
export const taskExecution = pgTable('task_execution', {
	id: uuid('id').defaultRandom().primaryKey(),
	taskId: uuid('task_id')
		.notNull()
		.references(() => task.id, { onDelete: 'cascade' }),
	userId: uuid('user_id')
		.notNull()
		.references(() => user.id, { onDelete: 'cascade' }),
	startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
	endedAt: timestamp('ended_at', { withTimezone: true }),
	endReason: taskExecutionEndReasonEnum('end_reason'),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

export const userRelations = relations(user, ({ many, one }) => ({
	sessions: many(session),
	accounts: many(account),
	groupMemberships: many(groupMember),
	ownedTasks: many(task, { relationName: 'taskOwner' }),
	createdTasks: many(task, { relationName: 'taskCreator' }),
	uploadedFiles: many(file),
	taskExecutions: many(taskExecution),
	mcpAccessKeys: many(mcpAccessKey),
	workSchedule: one(userWorkSchedule, {
		fields: [user.id],
		references: [userWorkSchedule.userId]
	})
}));

export const mcpAccessKeyRelations = relations(mcpAccessKey, ({ one }) => ({
	user: one(user, { fields: [mcpAccessKey.userId], references: [user.id] }),
	group: one(group, { fields: [mcpAccessKey.groupId], references: [group.id] })
}));

export const userWorkScheduleRelations = relations(userWorkSchedule, ({ one }) => ({
	user: one(user, { fields: [userWorkSchedule.userId], references: [user.id] })
}));

export const sessionRelations = relations(session, ({ one }) => ({
	user: one(user, { fields: [session.userId], references: [user.id] })
}));

export const accountRelations = relations(account, ({ one }) => ({
	user: one(user, { fields: [account.userId], references: [user.id] })
}));

export const groupRelations = relations(group, ({ many }) => ({
	members: many(groupMember),
	projects: many(project),
	invites: many(invite),
	mcpAccessKeys: many(mcpAccessKey)
}));

export const inviteRelations = relations(invite, ({ one }) => ({
	group: one(group, { fields: [invite.groupId], references: [group.id] }),
	invitedByUser: one(user, { fields: [invite.invitedBy], references: [user.id] })
}));

export const groupMemberRelations = relations(groupMember, ({ one }) => ({
	group: one(group, { fields: [groupMember.groupId], references: [group.id] }),
	member: one(user, { fields: [groupMember.memberId], references: [user.id] })
}));

export const projectRelations = relations(project, ({ one, many }) => ({
	group: one(group, { fields: [project.groupId], references: [group.id] }),
	versions: many(projectVersion),
	tasks: many(task),
	recurrences: many(taskRecurrence)
}));

export const projectVersionRelations = relations(projectVersion, ({ one, many }) => ({
	project: one(project, { fields: [projectVersion.projectId], references: [project.id] }),
	tasks: many(task)
}));

export const taskRecurrenceRelations = relations(taskRecurrence, ({ one, many }) => ({
	project: one(project, { fields: [taskRecurrence.projectId], references: [project.id] }),
	owner: one(user, {
		fields: [taskRecurrence.ownerId],
		references: [user.id],
		relationName: 'recurrenceOwner'
	}),
	creator: one(user, {
		fields: [taskRecurrence.createdBy],
		references: [user.id],
		relationName: 'recurrenceCreator'
	}),
	tasks: many(task)
}));

export const taskRelations = relations(task, ({ one, many }) => ({
	project: one(project, { fields: [task.projectId], references: [project.id] }),
	version: one(projectVersion, {
		fields: [task.projectVersionId],
		references: [projectVersion.id]
	}),
	owner: one(user, {
		fields: [task.ownerId],
		references: [user.id],
		relationName: 'taskOwner'
	}),
	creator: one(user, {
		fields: [task.createdBy],
		references: [user.id],
		relationName: 'taskCreator'
	}),
	recurrence: one(taskRecurrence, {
		fields: [task.recurrenceId],
		references: [taskRecurrence.id]
	}),
	files: many(file),
	executions: many(taskExecution)
}));

export const fileRelations = relations(file, ({ one }) => ({
	task: one(task, { fields: [file.taskId], references: [task.id] }),
	uploader: one(user, { fields: [file.uploadedBy], references: [user.id] })
}));

export const taskExecutionRelations = relations(taskExecution, ({ one }) => ({
	task: one(task, { fields: [taskExecution.taskId], references: [task.id] }),
	user: one(user, { fields: [taskExecution.userId], references: [user.id] })
}));
