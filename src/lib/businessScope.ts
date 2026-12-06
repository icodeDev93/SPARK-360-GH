export const ACTIVE_BUSINESS_KEY = 'bizzyapp:active-business-id';

// The open business is kept per browser tab (sessionStorage). Older versions kept it in
// localStorage; remove that leftover so nothing can read a stale business from it.
try {
  localStorage.removeItem(ACTIVE_BUSINESS_KEY);
} catch {
  // Storage may be unavailable (private mode); nothing to clean up then.
}

export function getStoredActiveBusinessId() {
  return sessionStorage.getItem(ACTIVE_BUSINESS_KEY);
}

export function setStoredActiveBusinessId(businessId: string | null) {
  if (businessId) sessionStorage.setItem(ACTIVE_BUSINESS_KEY, businessId);
  else sessionStorage.removeItem(ACTIVE_BUSINESS_KEY);
  window.dispatchEvent(new CustomEvent('bizzyapp:business-changed', { detail: businessId }));
}
