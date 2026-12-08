/** Barrel: executor registry. Handlers only from `executors/<name>/handler.ts`; Claude install from `executors/claude/install.ts`. */
export {
	EXECUTOR_HANDLERS,
	ExecutorHandler,
	activeManagedExecutors,
	executorPlan,
	executorSpecErrors,
	buildLineStage,
	runExecutorPreflight,
	runValidateCommandPreflight,
	validateCommandActive,
	type ExecutorPlan,
	type ExecutorPreflightContext,
	type PreflightResult,
} from './executors/registry.ts';