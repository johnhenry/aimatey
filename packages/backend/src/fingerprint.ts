/**
 * Notices when a conversation changed after an answer was made.
 *
 * @module
 */

/** A hash of 64 bits, two lanes of FNV-1a. It finds changes, and is not for security. */
export class Fingerprint {
  private a = 0x811c9dc5;
  private b = 0x9e3779b9;

  /** Add a JSON value. The order of keys does not matter. */
  add(value: unknown): void {
    const json = JSON.stringify(value ?? null, (_, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)))
        : v
    );
    for (let i = 0; i <= json.length; i++) {
      // NaN after the end counts as 0, which JSON never has: it separates the values.
      const code = json.charCodeAt(i);
      this.a = Math.imul(this.a ^ code, 0x01000193);
      this.b = Math.imul(this.b ^ code, 0x5bd1e995);
      this.b ^= this.b >>> 15;
    }
  }

  toString(): string {
    return [this.a, this.b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
  }
}
