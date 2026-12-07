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
  # ExpoModulesCore 58 은 Swift 6 모드(-swift-version 6)로 미리 빌드한 XCFramework 로 배포된다.
  # 이 모듈을 5.9 모드로 컴파일하면 AnyArgument(~Copyable 프로토콜)를 제약으로 쓰는
  # AsyncFunction/Function 클로저 오버로드가 모두 탈락하고, 남은
  # `AsyncFunction(_:_: OptimizedFunctionDescriptor)` 오버로드가 선택돼
  # "trailing closure passed to parameter of type 'OptimizedFunctionDescriptor' that does not
  # accept a closure" 로 빌드가 실패한다(TestFlight 실행 47751848049·47752793773).
  # 그래서 코어와 같은 6.0 으로 맞춘다.
  s.swift_version  = '6.0'
  s.source         = { git: 'https://github.com/seowoo5431/insta-place-map.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
