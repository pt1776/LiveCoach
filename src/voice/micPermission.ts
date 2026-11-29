/** Side panels can't show Chrome's mic prompt, so permission is granted once on a normal extension tab. */
export async function ensureMicPermission(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    if (status.state === 'granted') return true;
  } catch {
    // permissions.query unsupported: fall through to opening the page
  }
  openPermissionPage();
  return false;
}

export function openPermissionPage(): void {
  void browser.tabs.create({ url: browser.runtime.getURL('/permission.html') });
}
