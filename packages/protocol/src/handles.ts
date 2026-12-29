import { MAX_GEN, MAX_SLOTS } from "./constants.js";

export interface Handle {
  readonly slot: number;
  readonly gen: number;
}

export const ROOT_HANDLE: Handle = Object.freeze({ slot: 0, gen: 0 });

const TWO_POW_32 = 4_294_967_296;

export function packHandle(slot: number, gen: number): number {
  return gen * TWO_POW_32 + (slot >>> 0);
}

export function unpackHandle(packed: number): Handle {
  const slot = packed % TWO_POW_32;
  const gen = Math.floor(packed / TWO_POW_32);
  return { slot, gen };
}

export function isRootHandle(slot: number, gen: number): boolean {
  return slot === 0 && gen === 0;
}

export function isValidAllocatedHandle(slot: number, gen: number): boolean {
  return (
    Number.isInteger(slot) &&
    Number.isInteger(gen) &&
    slot >= 1 &&
    slot <= MAX_SLOTS &&
    gen >= 1 &&
    gen <= MAX_GEN
  );
}

/**
 * Allocates generational handles with slot reuse and permanent retirement once
 * a slot exhausts its 21-bit generation counter.
 */
export class HandleAllocator {
  private nextFreshSlot = 1;
  private readonly freeSlots: number[] = [];
  private readonly retiredGen = new Map<number, number>();
  private readonly live = new Map<number, number>();

  alloc(): Handle {
    while (this.freeSlots.length > 0) {
      const slot = this.freeSlots.pop()!;
      const prev = this.retiredGen.get(slot) ?? 0;
      if (prev >= MAX_GEN) continue; // permanently retired
      const gen = prev + 1;
      this.live.set(slot, gen);
      return { slot, gen };
    }
    if (this.nextFreshSlot > MAX_SLOTS) {
      throw new Error("Handle slot table exhausted");
    }
    const slot = this.nextFreshSlot++;
    const gen = 1;
    this.live.set(slot, gen);
    return { slot, gen };
  }

  retire(handle: Handle): boolean {
    const current = this.live.get(handle.slot);
    if (current === undefined || current !== handle.gen) {
      return false;
    }
    this.live.delete(handle.slot);
    this.retiredGen.set(handle.slot, handle.gen);
    if (handle.gen < MAX_GEN) {
      this.freeSlots.push(handle.slot);
    }
    return true;
  }

  isAlive(handle: Handle): boolean {
    if (isRootHandle(handle.slot, handle.gen)) return true;
    return this.live.get(handle.slot) === handle.gen;
  }

  reset(): void {
    this.nextFreshSlot = 1;
    this.freeSlots.length = 0;
    this.retiredGen.clear();
    this.live.clear();
  }
}
