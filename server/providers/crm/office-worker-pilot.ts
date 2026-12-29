import { withChannel, type QueueService } from '@nocobase/queue';
import {
  officePilotWake,
  type OfficePilotWake,
  type isolatedOfficePilot,
} from './office-pilot.js';

const queueName = 'office-pilot-isolated';
const channel = 'execute';
type Pilot = Pick<
  ReturnType<typeof isolatedOfficePilot>,
  'enqueue' | 'execute'
>;

// The host opts in explicitly. The queue is a wakeup transport. The editor
// ledger keeps the admitted event even if Memory loses a wake on hard exit.
export function isolatedOfficePilotWorker(queue: QueueService, pilot: Pilot) {
  return {
    consume: () =>
      queue.consumer(queueName).consume(
        withChannel(channel, async (_channel, message, signal) => {
          const wake = officePilotWake.safeParse(message);
          if (wake.success) await pilot.execute(wake.data, signal);
        }),
      ),
    // Republish the same identifiers on authorized recovery. Admission and
    // effects deduplicate in the ledger across queue IDs and process starts.
    async dispatch(input: OfficePilotWake) {
      const wake = officePilotWake.parse(input);
      await pilot.enqueue(wake);
      return queue.producer(queueName).publish(channel, wake);
    },
  };
}
