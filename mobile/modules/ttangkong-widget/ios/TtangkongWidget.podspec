require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'TtangkongWidget'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = package['license']
  s.author         = package['author']
  s.homepage       = package['homepage']
  s.platforms      = { :ios => '16.4' }
  # Expo SDK 58 에서는 `AsyncFunction("이름") { ... }` 클로저 DSL 이 이 타깃에서 컴파일되지 않는다
  # ("trailing closure passed to parameter of type 'OptimizedFunctionDescriptor' ...", TestFlight
  # 실행 47751848049·47752793773·47753497874). 두 모듈은 SDK 58 의 2.0 방식(`@ExpoModule` + `@JS`)
  # 으로 옮겼고, 그 코드는 5.9 모드(앱의 다른 Pod 와 동일)에서 컴파일된다.
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/seowoo5431/insta-place-map.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
