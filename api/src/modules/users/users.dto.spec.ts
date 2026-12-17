import { parseIosRelease } from './users.dto';

describe('iOS app-config releases', () => {
  it('accepts numerically ordered releases and only returns App Store metadata', () => {
    expect(parseIosRelease({
      latestVersion: '1.10.0', minVersion: '1.9.3', releaseNotes: ' Checkout fix ', apkUrl: '/app.apk',
    })).toEqual({ latestVersion: '1.10.0', minVersion: '1.9.3', releaseNotes: 'Checkout fix' });
  });

  it.each([undefined, null, {}, { latestVersion: 'dev' }, { latestVersion: '1.0.1', minVersion: '1.0.2' },
    { latestVersion: '1.0.1', minVersion: '0.x' }])('ignores invalid release metadata %p', (value) => {
    expect(parseIosRelease(value)).toBeNull();
  });
});
