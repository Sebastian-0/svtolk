/** What the Android TV app offers the web app it shows. */
export interface AndroidHost {
  exit(): void;
  connect(address: string): boolean;
}

export function androidHost(): AndroidHost | undefined {
  return (window as unknown as { SvtolkAndroid?: AndroidHost }).SvtolkAndroid;
}

/** Restarts the app on `serverUrl`; the Android app must load it from there, since its page comes from the server. */
export function restartOn(serverUrl: string, host = androidHost(), page: Pick<Location, "origin" | "reload"> = window.location): void {
  if (host && serverUrl && new URL(serverUrl).origin !== page.origin) host.connect(serverUrl);
  else page.reload();
}
