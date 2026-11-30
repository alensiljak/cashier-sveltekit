/** Runs of delta numbers, such as the ones a device has not read (see `DeltaState.missing`). */

export interface NumberRange {
	from: number;
	/** Included. */
	to: number;
	/** The user is not told about it. */
	quiet?: boolean;
}

/** Per device, its runs of numbers, which do not overlap. */
export type DeviceRanges = Record<string, NumberRange[]>;

const range = (from: number, to: number, quiet: boolean | undefined): NumberRange =>
	quiet ? { from, to, quiet: true } : { from, to };

export const hasNumber = (ranges: NumberRange[] | undefined, n: number): boolean =>
	!!ranges?.some((r) => n >= r.from && n <= r.to);

/** `ranges` without the numbers `from` to `to`. */
export function withoutNumbers(ranges: NumberRange[], from: number, to: number): NumberRange[] {
	return ranges.flatMap((r) => {
		if (r.to < from || r.from > to) return [r];
		const left = r.from < from ? [range(r.from, from - 1, r.quiet)] : [];
		const right = r.to > to ? [range(to + 1, r.to, r.quiet)] : [];
		return [...left, ...right];
	});
}

/** The numbers that are in both. Quiet where either is. */
export function intersectRanges(a: NumberRange[], b: NumberRange[]): NumberRange[] {
	const out: NumberRange[] = [];
	for (const x of a) {
		for (const y of b) {
			const from = Math.max(x.from, y.from);
			const to = Math.min(x.to, y.to);
			if (from <= to) out.push(range(from, to, x.quiet || y.quiet));
		}
	}
	return out.sort((x, y) => x.from - y.from);
}

/** Sets a device's runs, dropping the entry when there are none. */
export function setRanges(into: DeviceRanges, device: string, ranges: NumberRange[]): void {
	if (ranges.length) into[device] = ranges;
	else delete into[device];
}

/** The well-formed part of what was read from outside. */
export function parseDeviceRanges(raw: unknown): DeviceRanges {
	const out: DeviceRanges = {};
	if (!raw || typeof raw !== 'object') return out;
	for (const [device, ranges] of Object.entries(raw)) {
		if (!Array.isArray(ranges)) continue;
		const good = ranges.flatMap((r) =>
			Number.isFinite(r?.from) && Number.isFinite(r?.to) && r.from <= r.to
				? [range(r.from, r.to, r.quiet === true)]
				: []
		);
		setRanges(out, device, good);
	}
	return out;
}
