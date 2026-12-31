export { createDatabase, type Database, type Db } from './db';
export { createAccountRepository } from './accounts';
export { createSessionRepository } from './sessions';
export { createCharacterRepository } from './characters';
export { createEmailVerificationRepository } from './email-verifications';
export { createPasswordResetRepository } from './password-resets';
export { createBugReportRepository } from './bug-reports';
export { createModerationRepository } from './moderation';
export { loadGuestsOpen, saveGuestsOpen } from './guest-control'; // G1
// P1.2 (docs/milestones/P1.2.md §4).
export { createMaintenanceRepository } from './maintenance';
export { createTelemetryHeatRepository } from './telemetry';
export {
  createMemoryMaintenanceRepository,
  type MemoryMaintenanceRepository,
} from './memory-maintenance';
export {
  createMemoryTelemetryHeatRepository,
  type MemoryTelemetryHeatRepository,
} from './memory-telemetry';
// M5 (docs/milestones/M5.md).
export { createInventoryAdminRepository, createInventoryRepository } from './inventory';
export {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
  type MemoryLedgerRow,
} from './memory-inventory';
// M5.1 (docs/milestones/M5.1.md §4, ADR 0033).
export { createEventRepository } from './events';
export { createMemoryEventRepository, type MemoryEventRepository } from './memory-events';
// M7 (docs/milestones/M7.md, ADR 0032).
export { createHotbarRepository } from './hotbars';
export { createMemoryHotbarRepository, type MemoryHotbarRepository } from './memory-hotbars';
// M6.2 (ADR 0040): discoveries of characters.
export { createDiscoveryRepository } from './discoveries';
export {
  createMemoryDiscoveryRepository,
  type MemoryDiscoveryRepository,
} from './memory-discoveries';
// M6.1 (ADR 0051): quest logs of characters.
export { createQuestAdminRepository, createQuestRepository } from './quests';
export {
  createMemoryQuestRepository,
  createMemoryQuestStore,
  type MemoryQuestRepository,
  type MemoryQuestStore,
} from './memory-quests';
export {
  createMemoryModerationRepository,
  type MemoryModerationRepository,
} from './memory-moderation';
export {
  createMemoryBugReportRepository,
  type MemoryBugReportOptions,
  type MemoryBugReportRepository,
} from './memory-bug-reports';
export {
  createMemoryAccountRepository,
  createMemoryCharacterRepository,
  createMemoryEmailVerificationRepository,
  createMemoryPasswordResetRepository,
  createMemorySessionRepository,
  type MemoryAccountRepository,
  type MemoryCharacterRepository,
  type MemoryEmailVerificationRepository,
  type MemoryPasswordResetRepository,
  type MemoryPasswordResetTokenRow,
  type MemoryVerificationTokenRow,
  type MemoryRepositoryOptions,
  type MemorySessionRepository,
} from './memory';
// M4.16 (ADR 0056): settings that belong to the account.
export { createAccountSettingsRepository } from './account-settings';
export {
  createMemoryAccountSettingsRepository,
  createMemoryAccountSettingsStore,
  type MemoryAccountSettingsRepository,
  type MemoryAccountSettingsStore,
} from './memory-account-settings';
// M4.19 (ADR 0064, ADR 0065): bots of the server, hall of fame.
export { createBotRepository } from './bots';
export { createMemoryBotRepository, type MemoryBotRepository } from './memory-bots';
export { createHallOfFameRepository } from './hall-of-fame';
export { createMemoryHallOfFameRepository } from './memory-hall-of-fame';
// G1 (ADR 0098): guests.
export { createGuestRepository } from './guests';
export { createMemoryGuestRepository, type MemoryGuestRepository } from './memory-guests';
// U1 (ADR 0106): people for the admin menu.
export { createAccountsAdminRepository } from './accounts-admin';
export {
  createMemoryAccountsAdminRepository,
  type MemoryAccount,
  type MemoryAccountCharacter,
  type MemoryAccountsAdminRepository,
} from './memory-accounts-admin';
export * as schema from './schema';
