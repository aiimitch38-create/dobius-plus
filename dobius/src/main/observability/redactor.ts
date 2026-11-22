// Why a re-export: the redactor is pure and now lives in shared/ so the
// renderer's bug-report capture scrubs with the exact same rules.
export * from '../../shared/secret-redactor'
