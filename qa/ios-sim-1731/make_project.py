"""독립 실행 UI 테스트 번들용 Xcode 프로젝트(.xcodeproj)를 만든다.

앱 프로젝트(mobile/ios)는 건드리지 않는다. 이 스크립트는 작업 폴더에
SimScreensUITests.xcodeproj / 공유 스킴만 생성한다. (iOS 시뮬레이터 전용, 서명 없음)
"""
import plistlib
from pathlib import Path

TARGET = 'SimScreensUITests'
BUNDLE_ID = 'com.seowoo.pinmap.simcheck.simshots'

folder = Path(f'{TARGET}.xcodeproj')
shared = folder / 'xcshareddata' / 'xcschemes'
shared.mkdir(parents=True, exist_ok=True)

keys = 'project root products test source bundle build phase global_list target_list global_config target_config'.split()
ids = {k: f'{idx:024X}' for idx, k in enumerate(keys, 100)}
i = ids.__getitem__

objects = {
    i('project'): dict(
        isa='PBXProject', buildConfigurationList=i('global_list'),
        compatibilityVersion='Xcode 14.0', developmentRegion='en',
        hasScannedForEncodings='0', knownRegions=['en', 'Base'],
        mainGroup=i('root'), productRefGroup=i('products'), projectDirPath='',
        projectRoot='', targets=[i('test')],
    ),
    i('root'): dict(isa='PBXGroup', children=[i('source'), i('products')], sourceTree='<group>'),
    i('products'): dict(isa='PBXGroup', children=[i('bundle')], name='Products', sourceTree='<group>'),
    i('source'): dict(
        isa='PBXFileReference', lastKnownFileType='sourcecode.swift',
        path=f'{TARGET}.swift', sourceTree='<group>',
    ),
    i('bundle'): dict(
        isa='PBXFileReference', explicitFileType='wrapper.cfbundle',
        path=f'{TARGET}.xctest', sourceTree='BUILT_PRODUCTS_DIR',
    ),
    i('test'): dict(
        isa='PBXNativeTarget', buildConfigurationList=i('target_list'),
        buildPhases=[i('phase')], buildRules=[], dependencies=[], name=TARGET,
        productName=TARGET, productReference=i('bundle'),
        productType='com.apple.product-type.bundle.ui-testing',
    ),
    i('build'): dict(isa='PBXBuildFile', fileRef=i('source')),
    i('phase'): dict(
        isa='PBXSourcesBuildPhase', buildActionMask='2147483647',
        files=[i('build')], runOnlyForDeploymentPostprocessing='0',
    ),
}

for owner, name, settings in (
    ('global_list', 'global_config', {'IPHONEOS_DEPLOYMENT_TARGET': '26.0', 'SDKROOT': 'iphonesimulator'}),
    ('target_list', 'target_config', {
        'GENERATE_INFOPLIST_FILE': 'YES', 'SWIFT_VERSION': '5.0', 'TARGETED_DEVICE_FAMILY': '1',
        'PRODUCT_NAME': '$(TARGET_NAME)', 'PRODUCT_BUNDLE_IDENTIFIER': BUNDLE_ID,
        'SUPPORTED_PLATFORMS': 'iphonesimulator', 'CODE_SIGNING_ALLOWED': 'NO',
    }),
):
    objects[i(owner)] = dict(
        isa='XCConfigurationList', buildConfigurations=[i(name)],
        defaultConfigurationIsVisible='0', defaultConfigurationName='Debug',
    )
    objects[i(name)] = dict(isa='XCBuildConfiguration', name='Debug', buildSettings=settings)

with (folder / 'project.pbxproj').open('wb') as handle:
    plistlib.dump(
        dict(archiveVersion='1', objectVersion='56', classes={}, objects=objects, rootObject=i('project')),
        handle,
    )

ref = (
    '<BuildableReference BuildableIdentifier="primary" '
    f'BlueprintIdentifier="{i("test")}" BuildableName="{TARGET}.xctest" '
    f'BlueprintName="{TARGET}" ReferencedContainer="container:{TARGET}.xcodeproj"/>'
)
(shared / f'{TARGET}.xcscheme').write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="2650" version="1.7">
  <BuildAction parallelizeBuildables="NO" buildImplicitDependencies="NO"><BuildActionEntries>
    <BuildActionEntry buildForTesting="YES" buildForRunning="NO" buildForProfiling="NO" buildForArchiving="NO" buildForAnalyzing="NO">{ref}</BuildActionEntry>
  </BuildActionEntries></BuildAction>
  <TestAction buildConfiguration="Debug" selectedDebuggerIdentifier="Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier="Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv="NO">
    <Testables><TestableReference skipped="NO">{ref}</TestableReference></Testables>
  </TestAction>
</Scheme>""")
print(f'wrote {folder} for {TARGET} ({BUNDLE_ID})')
