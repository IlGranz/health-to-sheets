import { parseLink } from '../sheet';

jest.mock('expo-secure-store', () => ({}));

const encode = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_');

describe('parseLink', () => {
  const u = 'https://script.google.com/macros/s/abc/exec';

  it('reads the link printed by impostaCodice, inside any text', () => {
    const text = `Copia questo link: healthtosheets://collega#collega=${encode({ u, c: 'segreto' })} grazie`;
    expect(parseLink(text)).toEqual({ u, c: 'segreto' });
  });

  it('refuses an address that is not an Apps Script', () => {
    expect(parseLink(`#collega=${encode({ u: 'https://example.com/exec', c: 'x' })}`)).toBeNull();
  });

  it('refuses a link without a code, and text that is not a link', () => {
    expect(parseLink(`#collega=${encode({ u })}`)).toBeNull();
    expect(parseLink('ciao')).toBeNull();
    expect(parseLink('#collega=!!!')).toBeNull();
  });
});
