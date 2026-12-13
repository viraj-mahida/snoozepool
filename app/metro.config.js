const path = require('path')
const { getDefaultConfig } = require('expo/metro-config')
const { withUniwindConfig } = require('uniwind/metro')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

const uniwindConfig = withUniwindConfig(config, {
  cssEntryFile: './src/global.css',
  dtsFile: './src/uniwind-types.d.ts',
})

uniwindConfig.watchFolders = [...(uniwindConfig.watchFolders ?? []), path.resolve(__dirname, '../convex')]
uniwindConfig.resolver.extraNodeModules = {
  ...uniwindConfig.resolver.extraNodeModules,
  convex: path.resolve(__dirname, 'node_modules/convex'),
}
uniwindConfig.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')]

module.exports = uniwindConfig
