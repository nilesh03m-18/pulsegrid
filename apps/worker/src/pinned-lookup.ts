import type * as dns from "node:dns";
import type { LookupFunction } from "node:net";
import type { ValidatedTarget } from "@pulsegrid/shared/ssrf";

export function createPinnedLookup(validated: ValidatedTarget): LookupFunction {
  return (
    _hostname: string,
    options: dns.LookupOptions,
    callback: (
      err: NodeJS.ErrnoException | null,
      address: string | dns.LookupAddress[],
      family?: number,
    ) => void,
  ): void => {
    process.nextTick(() => {
      if (options.all === true) {
        callback(null, [
          {
            address: validated.ip,
            family: validated.family,
          },
        ]);
        return;
      }

      callback(null, validated.ip, validated.family);
    });
  };
}
