/**
 * The mark: five games as five bars, each shorter than the one before, the way Fearless thins a
 * plan across a series (the pick plan needs 5.1 bans to close in Game 1 and 2.0 in Game 5); the
 * last bar is the ember.
 */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden className="brand-mark">
      <rect x="3" y="5" width="4" height="22" rx="2" className="bm-1" />
      <rect x="9" y="9" width="4" height="18" rx="2" className="bm-2" />
      <rect x="15" y="13" width="4" height="14" rx="2" className="bm-3" />
      <rect x="21" y="17" width="4" height="10" rx="2" className="bm-4" />
      <rect x="27" y="22" width="3.4" height="5" rx="1.7" className="bm-5" />
    </svg>
  )
}

export const PRODUCT = 'Burn Order'
