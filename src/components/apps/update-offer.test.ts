/** A catalog app's update, judged against what the app's own record says runs (docs/personal-apps.md "Updates"). */
import { expect, it } from 'vitest';
import { catalogUpdateOffer, type CatalogListing } from './update-offer';

const listing = (over: Partial<CatalogListing> = {}): CatalogListing => ({ name: 'Bloom', version: 'v0.1.6', updateAvailable: true, renamedFrom: null, ...over });

it('offers the catalog\'s version while the app runs an older one', () => {
  expect(catalogUpdateOffer(listing(), 'v0.1.5')).toEqual({ version: 'v0.1.6', label: 'v0.1.6' });
});

it('stops offering it once the app\'s record shows the new version, though the listing was read before it switched', () => {
  expect(catalogUpdateOffer(listing({ updateAvailable: true }), 'v0.1.6')).toBeNull();
});

it('offers nothing the listing doesn\'t, nor before the app is installed', () => {
  expect(catalogUpdateOffer(listing({ updateAvailable: false }), 'v0.1.5')).toBeNull();
  expect(catalogUpdateOffer(listing(), null)).toBeNull();
  expect(catalogUpdateOffer(null, 'v0.1.5')).toBeNull();
});

it('names the new app when the catalog renamed it, even at the same version', () => {
  expect(catalogUpdateOffer(listing({ name: 'CRM', version: 'v0.1.0', renamedFrom: 'People' }), 'v0.1.0')).toEqual({ version: 'v0.1.0', label: 'CRM v0.1.0' });
});

it('shortens a commit as the person reads it', () => {
  expect(catalogUpdateOffer(listing({ version: 'a'.repeat(40) }), 'v0.1.5')?.label).toBe('aaaaaaa');
});
