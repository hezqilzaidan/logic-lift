/** Hands a file made in the browser to the user's downloads. */
export function saveBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // the click only starts the download; give it a moment before the URL goes away
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
