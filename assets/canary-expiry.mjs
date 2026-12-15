// Copyright 2026 Ryan Duguid
// SPDX-License-Identifier: Apache-2.0

// Expiry changes the current interpretation, never the last signed statement.
export function checkExpiry(notice, now) {
  const remaining = Date.parse(notice.dataset.expires) - now;
  if (remaining > 0) return remaining;
  notice.textContent = 'Current status unknown. No unexpired positive statement is shown. This does not indicate a withdrawal.';
  return 0;
}

const notice = globalThis.document?.getElementById('canary-validity');
if (notice) {
  const refresh = () => {
    const remaining = checkExpiry(notice, Date.now());
    if (remaining) setTimeout(refresh, Math.min(remaining, 86400000));
    else document.querySelector('.canary-status')?.classList.remove('canary-status--alive');
  };
  refresh();
}
