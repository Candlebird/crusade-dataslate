import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import pkg from '../../package.json';
import VersionLine from './VersionLine';

it('shows the version from package.json and a real date', () => {
  const html = renderToStaticMarkup(<VersionLine />);
  expect(html).toContain(`Version ${pkg.version}, updated `);
  expect(html).not.toContain('Invalid');
});
