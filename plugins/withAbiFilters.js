const { withGradleProperties } = require('expo/config-plugins');

/**
 * Drop every non-arm64 ABI (armeabi-v7a, x86, x86_64) from release builds so the APK
 * only ships native libraries for arm64-v8a (FAISAL, 2026-12-20: arm64 only).
 * React Native reads the `reactNativeArchitectures` gradle property.
 */
function withAbiFilters(config) {
  return withGradleProperties(config, (config) => {
    const key = 'reactNativeArchitectures';
    const value = 'arm64-v8a';
    const existing = config.modResults.find(
      (item) => item.type === 'property' && item.key === key
    );
    if (existing) {
      existing.value = value;
    } else {
      config.modResults.push({ type: 'property', key, value });
    }
    // AARs (WebRTC for Camera 2 internet) ship x86 libs too; the RN
    // property does not filter those, so exclude them at packaging.
    const exKey = 'android.packagingOptions.excludes';
    const exValue = 'lib/armeabi-v7a/**,lib/x86/**,lib/x86_64/**';
    const exExisting = config.modResults.find(
      (item) => item.type === 'property' && item.key === exKey
    );
    if (exExisting) {
      exExisting.value = exValue;
    } else {
      config.modResults.push({ type: 'property', key: exKey, value: exValue });
    }
    return config;
  });
}

module.exports = withAbiFilters;
