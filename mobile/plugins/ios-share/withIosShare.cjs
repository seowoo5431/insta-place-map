const { withXcodeProject } = require('@expo/config-plugins');
const { readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

module.exports = (config, { extensionName, appGroup, apiBaseUrl }) => withXcodeProject(config, async (mod) => {
  const origin = new URL(apiBaseUrl);
  if (origin.protocol !== 'https:') throw new Error('iOS 공유 API는 HTTPS 주소가 필요해요.');
  const source = await readFile(join(__dirname, 'ShareViewController.swift'), 'utf8');
  await writeFile(join(mod.modRequest.platformProjectRoot, extensionName, 'ShareViewController.swift'),
    source.replace('__APP_GROUP__', appGroup).replace('__API_BASE_URL__', origin.origin));
  return mod;
});
