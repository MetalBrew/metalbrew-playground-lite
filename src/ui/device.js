const { userAgent, userAgentData, platform, maxTouchPoints } = navigator;
export const harmony = /HarmonyOS|OpenHarmony|\bHMOS\b/i.test(
  `${userAgent} ${userAgentData?.platform || platform}`,
);
export const appleMobile =
  !harmony &&
  (/iPhone|iPad|iPod/i.test(userAgent) ||
    platform === 'iPhone' ||
    (platform === 'MacIntel' && maxTouchPoints > 1));
export const mobileDevice = Boolean(
  userAgentData?.mobile ||
  appleMobile ||
  (harmony
    ? /\bPhone\b|\bTablet\b|\bMobile\b/i.test(userAgent) ||
      (maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches)
    : /Android/i.test(userAgent)),
);

export const canTeleop = (entry) => entry.teleop && !mobileDevice;
