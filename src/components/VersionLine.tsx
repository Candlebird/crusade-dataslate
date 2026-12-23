/** Which release this is, and when it was published. The number comes from package.json: raise it with each release. */
export default function VersionLine() {
  const day = new Date(__BUILT_AT__).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  return <p className="muted small version-line">Version {__APP_VERSION__}, updated {day}</p>;
}
