import { z } from 'zod';

const principals = {
	roles: z.array(z.string().min(1)).optional(),
	users: z.array(z.string().min(1)).optional(),
	teams: z.array(z.string().min(1)).optional(),
	ownedByTeam: z.boolean().optional(),
};

/** Who may do an entity action. Port validates the policy, so it is passed on as is. */
const EntityActionSchema = z.strictObject({
	...principals,
	policy: z.record(z.string(), z.unknown()).optional(),
});

/** Per-property and per-relation permissions are passed on as is; Port validates them. */
const PerNameSchema = z.record(z.string(), z.record(z.string(), z.unknown()));

export const ENTITY_ACTIONS = ['read', 'register', 'update', 'unregister'] as const;
export const PER_NAME_ACTIONS = ['updateProperties', 'updateRelations', 'readProperties'] as const;

const BlueprintPermissionsSchema = z.strictObject({
	read: EntityActionSchema.optional(),
	register: EntityActionSchema.optional(),
	update: EntityActionSchema.optional(),
	unregister: EntityActionSchema.optional(),
	updateProperties: PerNameSchema.optional(),
	updateRelations: PerNameSchema.optional(),
	readProperties: PerNameSchema.optional(),
});

/**
 * Entity permissions of org-wide blueprints, keyed by blueprint identifier: the factory blueprints (`_factory_*`) and
 * any other blueprint, such as the ones a line's agents write to. The blueprint must exist when the permissions are
 * applied: it is in the org already, or the same file creates it. Port rejects roles, users and teams that don't exist.
 * An action you list replaces the fields you set on it; fields and actions you don't list are left as they are.
 */
export const PermissionsSchema = z.record(z.string().min(1), BlueprintPermissionsSchema);

export type BlueprintPermissions = z.infer<typeof BlueprintPermissionsSchema>;
export type Permissions = z.infer<typeof PermissionsSchema>;
