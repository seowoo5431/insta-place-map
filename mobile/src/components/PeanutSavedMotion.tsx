import { useState } from 'react';
import { Image, UIManager, View } from 'react-native';

import { useMotionSettings } from '../hooks/useMotionSettings';

const animation = require('../../assets/peanut-save.json');
const still = require('../../assets/peanut-save-still.png');

/** 저장 완료 카드에만 재생하는 장식. 개발용 구형 앱에서도 완료 화면은 바로 열린다. */
export function PeanutSavedMotion({ size = 54 }: { size?: number }) {
  const motion = useMotionSettings();
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  if (!motion.ready || !motion.animated || failed || !UIManager.hasViewManagerConfig('LottieAnimationView')) {
    return <Image source={still} style={style} resizeMode="contain" accessible={false} />;
  }

  const Player = (require('lottie-react-native') as typeof import('lottie-react-native')).default;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Player
        source={animation}
        style={style}
        autoPlay
        loop={false}
        onAnimationFailure={() => setFailed(true)}
      />
    </View>
  );
}
