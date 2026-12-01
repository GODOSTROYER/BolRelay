import { PhoneService as SharedPhoneService } from '../../src/phone/service.ts';
import type { PhoneStore } from './store.ts';

export { PhoneError, type PhoneInterpreter } from '../../src/phone/service.ts';

/** The shared handover checks, kept in this server's SQLite store. */
export class PhoneService extends SharedPhoneService<PhoneStore> {}
