import type { Server } from 'node:http';
import type { PhoneCapabilities } from '../../src/phone/types.ts';
import { extractWithModel, modelConfiguration } from '../model.ts';
import { phoneConfigurationStatus } from './config.ts';
import { createPhoneTransport } from './live.ts';
import { createPhoneHttp } from './http.ts';
import { PhoneService, type PhoneInterpreter } from './service.ts';
import { PhoneStore } from './store.ts';

export function phoneCapabilities(): PhoneCapabilities {
  const status = phoneConfigurationStatus();
  const missing = [...status.missing];
  const invalid = [...status.invalid];
  const access = process.env.BOLRELAY_PHONE_ACCESS_TOKEN;
  if (!access) missing.push('BOLRELAY_PHONE_ACCESS_TOKEN');
  else if (access.length < 24)
    invalid.push('BOLRELAY_PHONE_ACCESS_TOKEN must contain at least 24 characters.');
  const parser = process.env.BOLRELAY_PHONE_PARSER === 'model' ? 'model' : 'local-rules';
  if (parser === 'model' && !modelConfiguration())
    missing.push('Complete BOLRELAY_MODEL_* configuration');
  const liveConfigured = status.configured && missing.length === 0 && invalid.length === 0;
  return {
    provider: 'vobiz',
    speechProvider: status.speechProvider,
    liveConfigured,
    rehearsalAvailable: true,
    requiresToken: true,
    missing,
    invalid,
    inboundNumber: status.inboundNumber,
    parser,
    reason: liveConfigured
      ? undefined
      : 'Live calling needs server configuration. Rehearsal uses the same handover checks without making a call.',
  };
}

function createRuntime() {
  const store = new PhoneStore();
  let interpreter: PhoneInterpreter | undefined;
  if (process.env.BOLRELAY_PHONE_PARSER === 'model') {
    interpreter = async ({ text, state, utteranceId, language, signal }) => {
      const config = modelConfiguration();
      if (!config) throw new Error('Model extraction is not configured.');
      return extractWithModel(
        { text, items: state.items, utteranceId, language, role: 'incoming' },
        config,
        fetch,
        signal,
      );
    };
  }
  const service = new PhoneService(store, interpreter);
  const transport = createPhoneTransport({
    getSession: (id) => store.get(id),
    startCall: (id, callId) => service.startCall(id, callId),
    transcript: async (id, text, utteranceId, version, signal) => {
      const session = await service.transcript(id, text, utteranceId, version, signal);
      return {
        prompt: session.currentPrompt,
        version: session.version,
        confirmed: session.outcome === 'confirmed',
      };
    },
    callEnded: (id, failed) => {
      if (store.get(id)) service.ended(id, failed);
    },
  });
  return {
    service,
    transport,
    handle: createPhoneHttp({
      service,
      transport,
      capabilities: phoneCapabilities,
      operatorToken: () => process.env.BOLRELAY_PHONE_ACCESS_TOKEN,
    }),
  };
}

let runtime: ReturnType<typeof createRuntime> | undefined;
export function phoneRuntime() {
  return (runtime ??= createRuntime());
}
const attached = new WeakSet<Server>();
export function attachPhoneServer(server: Server): void {
  if (attached.has(server)) return;
  attached.add(server);
  phoneRuntime().transport.attach(server);
}
