import { msg } from './language.js';
const icons = {
  "tips": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M40 20C40 26.8077 35.7484 32.6224 29.7555 34.9336H24H18.2445C12.2516 32.6224 8 26.8077 8 20C8 11.1634 15.1634 4 24 4C32.8366 4 40 11.1634 40 20Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"3.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M29.7557 34.9336L29.0766 43.0831C29.0334 43.6014 28.6001 44 28.08 44H19.9203C19.4002 44 18.9669 43.6014 18.9238 43.0831L18.2446 34.9336\" stroke=\"currentColor\" stroke-width=\"3.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M18 17V23L24 20L30 23V17\" stroke=\"currentColor\" stroke-width=\"3.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "cones": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M24 8L4 40H44L24 8Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M30 32L24 28L18 32\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M24 28V22\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "coordinate-system": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M24 12L38 20V36L24 44L10 36V20L24 12Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M24 6V12\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M10 20L24 28L38 20\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M38 36L44 39\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M4 39L10 36\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M24 28V44\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M31 16L38 20V28M17 16L10 20V28M17 40L24 44L31 40\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/></svg>",
  "expand-text-input": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M22 42H6V26\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M26 6H42V22\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "collapse-text-input": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M44 20H28V4\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M4 28H20V44\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "ppt": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M4 8H44\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M8 8H40V34H8V8Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M22 16L27 21L22 26\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M16 42L24 34L32 42\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "notice": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M24 5L2 43H46L24 5Z\" fill=\"currentColor\" stroke=\"currentColor\" stroke-width=\"4\" stroke-linejoin=\"round\"/><path d=\"M24 35V36\" stroke=\"var(--notice-ink)\" stroke-width=\"4\" stroke-linecap=\"round\"/><path d=\"M24 19.0005L24.0083 29\" stroke=\"var(--notice-ink)\" stroke-width=\"4\" stroke-linecap=\"round\"/></svg>",
  "arrow": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M41.9999 24H5.99994\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M30 12L42 24L30 36\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "back": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M5.79889 24H41.7989\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M17.7988 36L5.79883 24L17.7988 12\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "down": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M36 18L24 30L12 18\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "right": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M19 12L31 24L19 36\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "up": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M13 30L25 18L37 30\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "mouse": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M24 16H12V32C12 38.6274 17.3726 44 24 44C30.6274 44 36 38.6274 36 32V16H24Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M36 16C36 9.37258 30.6274 4 24 4V16H36Z\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M24 4C17.3726 4 12 9.37258 12 16H24V4Z\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "vr": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M2 12H46V36H30L24 30L18 36H2V12Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M13 28C15.2091 28 17 26.2091 17 24C17 21.7909 15.2091 20 13 20C10.7909 20 9 21.7909 9 24C9 26.2091 10.7909 28 13 28Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M35 28C37.2091 28 39 26.2091 39 24C39 21.7909 37.2091 20 35 20C32.7909 20 31 21.7909 31 24C31 26.2091 32.7909 28 35 28Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "headset": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M5 16H43C43.5523 16 44 16.4477 44 17V39C44 39.5523 43.5523 40 43 40H30L24.0083 34.0013L18 40H5C4.44772 40 4 39.5523 4 39V17C4 16.4477 4.44772 16 5 16Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M14 32C16.2091 32 18 30.2091 18 28C18 25.7909 16.2091 24 14 24C11.7909 24 10 25.7909 10 28C10 30.2091 11.7909 32 14 32Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M34 32C36.2091 32 38 30.2091 38 28C38 25.7909 36.2091 24 34 24C31.7909 24 30 25.7909 30 28C30 30.2091 31.7909 32 34 32Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M6 10H42H6Z\" fill=\"none\"/><path d=\"M6 10H42\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "phone": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><rect x=\"11\" y=\"4\" width=\"26\" height=\"40\" rx=\"3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\"/><path d=\"M22 10L26 10\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M20 38H28\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "hand": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M9.58303 27.1824C7.86719 28.3542 7.00928 30.2934 7.00928 33.0002C7.00928 37.0602 12.0001 44.0002 16.5006 44.0002C21.001 44.0002 23.6111 44.0002 28.016 44.0002C32.421 44.0002 35.0965 40.1495 35.0965 37.0602C35.0965 32.9069 35.0965 28.7536 35.0965 24.6002C35.0965 22.8072 33.6456 21.3522 31.8525 21.3472C30.0659 21.3422 28.6135 22.7865 28.6085 24.5731C28.6085 24.5761 28.6085 24.5791 28.6085 24.5821V24.6836\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/><path d=\"M10.9814 29.4453V7.66246C10.9814 5.88568 12.4218 4.44531 14.1986 4.44531C15.9754 4.44531 17.4157 5.88568 17.4157 7.66246V23.6479\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/><path d=\"M17.4155 24.0001V19.8076C17.4155 18.2589 18.671 17.0034 20.2197 17.0034C21.7684 17.0034 23.0239 18.2589 23.0239 19.8076V24.4272\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M23 24.6583V21.8076C23 20.2589 24.2555 19.0034 25.8042 19.0034C27.3529 19.0034 28.6084 20.2589 28.6084 21.8076V25.0034\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M11 8H41\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/><path d=\"M36 12.5L37.6667 11L41 8L37.6667 5L36 3.5\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "palm": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M41 38H19V44H41V38Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M19.0001 38C12.4812 30.8771 8.74054 26.7492 7.77829 25.6162C6.33491 23.9168 6.941 21.996 10.5532 21.996C14.1653 21.996 16.2485 27.2814 19.0001 27.2814C19.0165 27.2848 19.0176 20.5257 19.0034 7.00404C19.0017 5.3467 20.3438 4.00174 22.0012 4L22.0043 4C23.6635 4 25.0085 5.34501 25.0085 7.00417V15.0136C32.9813 16.2224 37.3158 16.8893 38.0122 17.0144C39.0567 17.2019 41.0001 18.199 41.0001 21.068C41.0001 22.9807 41.0001 27.9581 41.0001 38H19.0001Z\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/></svg>",
  "robot": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><rect x=\"9\" y=\"18\" width=\"30\" height=\"24\" rx=\"2\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\"/><circle cx=\"17\" cy=\"26\" r=\"2\" fill=\"currentColor\"/><circle cx=\"31\" cy=\"26\" r=\"2\" fill=\"currentColor\"/><path d=\"M20 32C18.8954 32 18 32.8954 18 34C18 35.1046 18.8954 36 20 36V32ZM28 36C29.1046 36 30 35.1046 30 34C30 32.8954 29.1046 32 28 32V36ZM20 36H28V32H20V36Z\" fill=\"currentColor\"/><path d=\"M24 10V18\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M4 26V34\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M44 26V34\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><circle cx=\"24\" cy=\"8\" r=\"2\" stroke=\"currentColor\" stroke-width=\"2.5\"/></svg>",
  "command": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M9.45455 14.9091C10.5023 14.9091 12.3205 14.9091 14.9091 14.9091C14.9091 12.2333 14.9091 10.4151 14.9091 9.45455C14.9091 6.44208 12.467 4 9.45455 4C6.44208 4 4 6.44208 4 9.45455C4 12.467 6.44208 14.9091 9.45455 14.9091Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M9.45455 33.0909H14.9091V38.5454C14.9091 41.5579 12.467 44 9.45455 44C6.44208 44 4 41.5579 4 38.5454C4 35.533 6.44208 33.0909 9.45455 33.0909Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><rect x=\"14.9092\" y=\"14.9091\" width=\"18.1818\" height=\"18.1818\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M38.5454 14.9091H33.0908V9.45455C33.0908 6.44208 35.5329 4 38.5454 4C41.5578 4 43.9999 6.44208 43.9999 9.45455C43.9999 12.467 41.5578 14.9091 38.5454 14.9091Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M38.5454 33.0909C41.5578 33.0909 43.9999 35.533 43.9999 38.5454C43.9999 41.5579 41.5578 44 38.5454 44C35.5329 44 33.0908 41.5579 33.0908 38.5454V33.0909H38.5454Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/></svg>",
  "refresh": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M42 8V24\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M6 24L6 40\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M42 24C42 14.0589 33.9411 6 24 6C18.9145 6 14.3216 8.10896 11.0481 11.5M6 24C6 33.9411 14.0589 42 24 42C28.8556 42 33.2622 40.0774 36.5 36.9519\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "check": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M24 44C29.5228 44 34.5228 41.7614 38.1421 38.1421C41.7614 34.5228 44 29.5228 44 24C44 18.4772 41.7614 13.4772 38.1421 9.85786C34.5228 6.23858 29.5228 4 24 4C18.4772 4 13.4772 6.23858 9.85786 9.85786C6.23858 13.4772 4 18.4772 4 24C4 29.5228 6.23858 34.5228 9.85786 38.1421C13.4772 41.7614 18.4772 44 24 44Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M16 24L22 30L34 18\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "caution": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M24 5L2 43H46L24 5Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M24 35V36\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/><path d=\"M24 19.0005L24.0083 29\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/></svg>",
  "usb": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M12 22C14.2091 22 16 20.2091 16 18C16 15.7909 14.2091 14 12 14C9.79086 14 8 15.7909 8 18C8 20.2091 9.79086 22 12 22Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M36 28C38.2091 28 40 26.2091 40 24C40 21.7909 38.2091 20 36 20C33.7909 20 32 21.7909 32 24C32 26.2091 33.7909 28 36 28Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M19 9L24 4L29 9\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M25 39L12 28.2632V22\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M36 28V32.7895L24 41\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M24 4V43\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M21 44H27\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "copy": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M13 12.4316V7.8125C13 6.2592 14.2592 5 15.8125 5H40.1875C41.7408 5 43 6.2592 43 7.8125V32.1875C43 33.7408 41.7408 35 40.1875 35H35.5163\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M32.1875 13H7.8125C6.2592 13 5 14.2592 5 15.8125V40.1875C5 41.7408 6.2592 43 7.8125 43H32.1875C33.7408 43 35 41.7408 35 40.1875V15.8125C35 14.2592 33.7408 13 32.1875 13Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/></svg>",
  "pause": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M16 12V36\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M32 12V36\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "play": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M15 24V11.8756L25.5 17.9378L36 24L25.5 30.0622L15 36.1244V24Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/></svg>",
  "sum": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M19 7V19H7C5.89543 19 5 19.8954 5 21V41C5 42.1046 5.89543 43 7 43H27C28.1046 43 29 42.1046 29 41V29H41C42.1046 29 43 28.1046 43 27V7C43 5.89543 42.1046 5 41 5H21C19.8954 5 19 5.89543 19 7Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "close": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M8 8L40 40\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M8 40L40 8\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "move": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M22 43C17.2742 41.2327 13.3325 35.1851 11.3597 31.6428C10.5079 30.1134 10.9566 28.2347 12.3236 27.1411C13.8473 25.9222 16.0438 26.0438 17.4236 27.4236L19 29V17.5C19 16.1193 20.1193 15 21.5 15C22.8807 15 24 16.1193 24 17.5V23.5C24 22.1193 25.1193 21 26.5 21C27.8807 21 29 22.1193 29 23.5V25.5C29 24.1193 30.1193 23 31.5 23C32.8807 23 34 24.1193 34 25.5V27.5C34 26.1193 35.1193 25 36.5 25C37.8807 25 39 26.1193 39 27.5V35.368C39 36.4383 38.7354 37.496 38.1185 38.3707C37.0949 39.8219 35.255 42.0336 33 43C29.5 44.5 26.3701 44.6343 22 43Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M10 8L32 8\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M14.0003 12L10 8L14 4\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M28 4L32 8L28 12\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "rotate": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M12 24H42V42H12V24Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M6 8V17H15\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M38.4747 13.2985C35.1956 8.87049 29.933 6 24 6C18.1788 6 13.0029 8.76334 9.71272 13.0498L6 17\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "loading": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M24 4V8\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M34 6.6795L32 10.1436\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M41.3203 14L37.8562 16\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M44 24H40\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M41.3203 34L37.8562 32\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M34 41.3205L32 37.8564\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M24 44V40\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M14 41.3205L16 37.8564\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M6.67969 34L10.1438 32\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M4 24H8\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M6.67969 14L10.1438 16\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M14 6.6795L16 10.1436\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>",
  "help": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M24 44C29.5228 44 34.5228 41.7614 38.1421 38.1421C41.7614 34.5228 44 29.5228 44 24C44 18.4772 41.7614 13.4772 38.1421 9.85786C34.5228 6.23858 29.5228 4 24 4C18.4772 4 13.4772 6.23858 9.85786 9.85786C6.23858 13.4772 4 18.4772 4 24C4 29.5228 6.23858 34.5228 9.85786 38.1421C13.4772 41.7614 18.4772 44 24 44Z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linejoin=\"round\"/><path d=\"M24 28.6248V24.6248C27.3137 24.6248 30 21.9385 30 18.6248C30 15.3111 27.3137 12.6248 24 12.6248C20.6863 12.6248 18 15.3111 18 18.6248\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M24 37.6248C25.3807 37.6248 26.5 36.5055 26.5 35.1248C26.5 33.7441 25.3807 32.6248 24 32.6248C22.6193 32.6248 21.5 33.7441 21.5 35.1248C21.5 36.5055 22.6193 37.6248 24 37.6248Z\" fill=\"currentColor\"/></svg>",
  "stop": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M39 6H9C7.34315 6 6 7.34315 6 9V39C6 40.6569 7.34315 42 9 42H39C40.6569 42 42 40.6569 42 39V9C42 7.34315 40.6569 6 39 6Z\" fill=\"currentColor\" stroke=\"currentColor\" stroke-width=\"2.5\"/></svg>",
  "tap": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M15 26V15C15 13.3431 16.3431 12 18 12C19.6569 12 21 13.3431 21 15V26\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M39 25V31.5C39 37.8513 33.8513 43 27.5 43H26.5C20.1487 43 15 37.8513 15 31.5V25\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M21 29V27.1058V24C21 22.3431 22.3431 21 24 21C25.6569 21 27 22.3431 27 24V27.1818V29\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M27 29V27.1058V24C27 22.3431 28.3431 21 30 21C31.6569 21 33 22.3431 33 24V27.1818V29\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M33 29V27.1058V24C33 22.3431 34.3431 21 36 21C37.6569 21 39 22.3431 39 24V27.1818V29\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/><path d=\"M28 15C28 13.9489 27.8378 12.9357 27.5371 11.9839C27.2008 10.9195 26.6913 9.93208 26.0415 9.0547C24.2198 6.59472 21.2961 5 18 5C14.7039 5 11.7802 6.59472 9.95847 9.0547C9.30873 9.93208 8.79916 10.9195 8.46286 11.9839C8.16217 12.9357 8 13.9489 8 15\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/></svg>",
  "drag": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M19 10C19 12.2091 17.2091 14 15 14C12.7909 14 11 12.2091 11 10C11 7.79086 12.7909 6 15 6C17.2091 6 19 7.79086 19 10ZM15 28C17.2091 28 19 26.2091 19 24C19 21.7909 17.2091 20 15 20C12.7909 20 11 21.7909 11 24C11 26.2091 12.7909 28 15 28ZM15 42C17.2091 42 19 40.2091 19 38C19 35.7909 17.2091 34 15 34C12.7909 34 11 35.7909 11 38C11 40.2091 12.7909 42 15 42Z\" fill=\"currentColor\"/><path fill-rule=\"evenodd\" clip-rule=\"evenodd\" d=\"M37 10C37 12.2091 35.2091 14 33 14C30.7909 14 29 12.2091 29 10C29 7.79086 30.7909 6 33 6C35.2091 6 37 7.79086 37 10ZM33 28C35.2091 28 37 26.2091 37 24C37 21.7909 35.2091 20 33 20C30.7909 20 29 21.7909 29 24C29 26.2091 30.7909 28 33 28ZM33 42C35.2091 42 37 40.2091 37 38C37 35.7909 35.2091 34 33 34C30.7909 34 29 35.7909 29 38C29 40.2091 30.7909 42 33 42Z\" fill=\"currentColor\"/></svg>",
  "dot": "<svg width=\"SIZE\" height=\"SIZE\" viewBox=\"0 0 48 48\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\"><circle cx=\"24\" cy=\"24\" r=\"20\" fill=\"currentColor\" stroke=\"currentColor\" stroke-width=\"4\"/></svg>"
};
export const icon = (name, size = 24) => `<span class="icon" aria-hidden="true">${icons[name].replaceAll('SIZE', Math.round(size * 0.9))}</span>`;
export const statusDot = (color) => `<span class="xr-dot ${color}" aria-hidden="true">${icons.dot.replaceAll('SIZE', 9)}</span>`;

import manifest, { scenes } from 'virtual:scene-resources';
import { gatherICE, openPhoneSignal } from './phone-signal.js';

export { manifest, scenes };
export const loadingDelay = 500;
export const loadingMinimum = 600;
export const transitionDuration = 280;
export const sceneTransitionDuration = 200;
export const previewResource = (name, theme) => {
  const key = scenes[name].preview;
  const themed = theme === 'light' ? key?.replace(/\.webp$/, '-light.webp') : key;
  return manifest[themed] ? themed : key;
};
export const modelResources = (name) => scenes[name].resources;
export const resourceIdentity = (keys) => JSON.stringify(keys.map((key) => manifest[key].url).sort());
export const dynamicsResources = (name) => ['mujoco', `scenes/${name}/dynamics.mjb`, `scenes/${name}/dynamics.json`];
export const runtimeResources = ['mujoco', 'ort', 'physics/daqp.mjs', 'physics/daqp.wasm', 'physics/locus.mjb', 'physics/locus.json', 'physics/locus-semi_lv1.onnx'];
export const scenarioName = (name) => name.replace(/_hand$/, '');
export const grainResource = (name) => scenarioName(name) === 'A05_popcorn'
  ? `physics/grains${name.endsWith('_hand') ? '_hand' : ''}.json` : null;
export const sceneResources = (name) => [...runtimeResources, `scenes/${name}/physics.mjb`, `scenes/${name}/physics.json`, ...(grainResource(name) ? ['jolt', grainResource(name)] : [])];

const resourceURLs = new Set(Object.values(manifest).map((file) => file.transportURL || file.url));
const resourceTimings = new Map();
const recordTimings = (entries) => {
  for (const entry of entries) if (entry.initiatorType === 'fetch' && resourceURLs.has(entry.name)) resourceTimings.set(entry.name, entry);
};
const timingObserver = new PerformanceObserver((list) => recordTimings(list.getEntries()));
timingObserver.observe({ entryTypes: ['resource'] });

export class Downloads {
  constructor(report) {
    this.report = report;
    this.files = new Map();
    this.controller = new AbortController();
  }
  async load(keys) {
    return Promise.all(keys.map((key) => {
      const existing = this.files.get(key);
      if (existing && (existing.bytes || !existing.status.done)) {
        this.report({ ...existing.status, cached: existing.status.done ? true : existing.status.cached });
        return existing.promise;
      }
      const file = { status: { key, size: manifest[key].size, loaded: 0, cached: null, done: false } };
      this.files.set(key, file);
      file.promise = this.read(key, file, this.controller.signal).catch((error) => { if (this.files.get(key) === file) this.files.delete(key); throw error; });
      return file.promise;
    }));
  }
  async read(key, file, signal) {
    const { url: logicalURL, transportURL, size, encoding, decodedSize } = manifest[key];
    const url = transportURL || logicalURL;
    const started = performance.now();
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(msg.runtime.resourceFailed(response.status, key));
    const decoded = encoding && response.headers.get('Content-Encoding')?.split(',').some((value) => value.trim() === encoding);
    const expectedSize = decoded ? decodedSize : size;
    file.status.cached = false;
    this.report(file.status);
    const reader = response.body.getReader();
    const bytes = new Uint8Array(expectedSize);
    let offset = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes.set(value, offset);
        offset += value.byteLength;
        file.status.loaded = Math.round(offset / expectedSize * size);
        if (!file.status.cached) this.report(file.status);
      }
    } finally { reader.releaseLock(); }
    if (offset !== expectedSize) throw new Error(msg.runtime.sizeChanged(key));
    recordTimings(timingObserver.takeRecords());
    const timing = resourceTimings.get(url);
    file.status.cached = !!timing && timing.startTime >= started && timing.transferSize === 0 && timing.decodedBodySize > 0;
    file.bytes = encoding && !decoded ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(encoding))).arrayBuffer()) : bytes;
    if (encoding && file.bytes.length !== decodedSize) throw new Error(msg.runtime.decompressedSize(key));
    file.status.loaded = size;
    file.status.done = true;
    this.report(file.status);
    return file.bytes;
  }
  cancel() {
    this.controller.abort();
    this.controller = new AbortController();
    for (const [key, file] of this.files) if (!file.status.done) this.files.delete(key);
  }
  bytes(key) { return this.files.get(key).bytes; }
  json(key) { return JSON.parse(new TextDecoder().decode(this.bytes(key))); }
  release(keys) {
    for (const key of keys) {
      const file = this.files.get(key);
      if (file?.status.done) { file.bytes = null; file.promise = null; }
    }
  }
  async module(key) {
    const url = URL.createObjectURL(new Blob([this.bytes(key)], { type: 'text/javascript' }));
    try { return await import(url); }
    finally { URL.revokeObjectURL(url); }
  }
}

export function writeTarget(matrix, pose) {
  for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) pose[row][column] = matrix.elements[column * 4 + row];
  return pose;
}

export const PROTOCOL = 4;
export const POSE_BYTES = 52;
export const STALE_MS = 300;

export function writePose(view, calibration, epoch, sequence, time, quaternion, position) {
  view.setUint32(0, PROTOCOL, true);
  view.setUint32(4, epoch, true);
  view.setUint32(8, sequence, true);
  view.setUint32(12, calibration, true);
  view.setFloat64(16, time, true);
  view.setFloat32(24, quaternion.w, true);
  view.setFloat32(28, quaternion.x, true);
  view.setFloat32(32, quaternion.y, true);
  view.setFloat32(36, quaternion.z, true);
  view.setFloat32(40, position.x, true);
  view.setFloat32(44, position.y, true);
  view.setFloat32(48, position.z, true);
  return view.buffer;
}

export function readPose(buffer, result) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== POSE_BYTES) return false;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== PROTOCOL) return false;
  result.quaternion.set(view.getFloat32(28, true), view.getFloat32(32, true), view.getFloat32(36, true), view.getFloat32(24, true));
  result.position.set(view.getFloat32(40, true), view.getFloat32(44, true), view.getFloat32(48, true));
  result.time = view.getFloat64(16, true);
  if (!Number.isFinite(result.time) || ![result.position.x, result.position.y, result.position.z].every(Number.isFinite) || !(Math.abs(result.quaternion.length() - 1) <= 0.02)) return false;
  result.calibration = view.getUint32(12, true);
  result.epoch = view.getUint32(4, true);
  result.sequence = view.getUint32(8, true);
  result.quaternion.normalize();
  return true;
}


export function createPeer({ role, room, token, onOpen, onControl, onPose, onStatus, onClose }) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const signal = openPhoneSignal({ role, room, token,
    onOpen() { sendSignal({ type: 'join', role, room, token }); },
    onMessage: receive,
    onError(error) { if (!closed && !opened) fail(error.message || msg.camera.serviceFailed); },
    onClose() { if (!closed && !opened) fail(msg.runtime.pairingEnded); },
  });
  let control, pose, closed = false, opened = false, offered = false;
  let incoming = Promise.resolve();
  const candidates = [];
  const sendSignal = (message) => signal.send(message).catch((error) => { if (!closed && !opened) fail(error.message); });
  let timer;
  function startDeadline() {
    timer ??= setTimeout(() => {
      if (closed || opened) return;
      if (!pc.remoteDescription) fail(msg.runtime.noResponse);
      else fail(msg.runtime.connectionTimeout);
    }, 20000);
  }
  if (role === 'phone') startDeadline();
  function fail(reason) {
    if (closed) return;
    close();
    onClose(reason);
  }
  function checkOpen() {
    if (closed || opened || control?.readyState !== 'open' || pose?.readyState !== 'open') return;
    opened = true;
    clearTimeout(timer);
    signal.connected();
    onOpen();
  }
  function channel(value) {
    if (value.label === 'control') {
      control = value;
      value.onmessage = ({ data }) => {
        try {
          if (typeof data !== 'string' || data.length > 4096) throw new Error();
          const message = JSON.parse(data);
          if (message.version !== PROTOCOL) { fail(msg.runtime.mismatch); return; }
          onControl(message);
        } catch { fail(msg.runtime.invalidMessage); }
      };
    } else if (value.label === 'pose') {
      pose = value;
      value.binaryType = 'arraybuffer';
      value.onmessage = ({ data }) => onPose?.(data);
    } else { value.close(); return; }
    value.onopen = checkOpen;
    value.onclose = () => fail(msg.runtime.disconnected);
    value.onerror = () => fail(msg.runtime.channelError);
    checkOpen();
  }
  if (role === 'desktop') {
    channel(pc.createDataChannel('control', { ordered: true }));
    channel(pc.createDataChannel('pose', { ordered: false, maxRetransmits: 0 }));
  } else pc.ondatachannel = ({ channel: value }) => channel(value);
  pc.onicecandidate = ({ candidate }) => { if (candidate && !signal.completeICE) sendSignal({ type: 'signal', candidate: candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') fail(msg.runtime.failed);
    else if (pc.connectionState === 'disconnected') onStatus(msg.runtime.interrupted);
  };
  async function offer() {
    if (role !== 'desktop' || offered || closed) return;
    offered = true;
    startDeadline();
    onStatus(msg.runtime.connecting);
    await pc.setLocalDescription(await pc.createOffer());
    if (signal.completeICE) await gatherICE(pc);
    if (!closed) await sendSignal({ type: 'signal', description: pc.localDescription.toJSON() });
  }
  function receive(message) {
    incoming = incoming.then(async () => {
      if (closed) return;
      if (message.type === 'error') { fail(message.reason); return; }
      if (message.type === 'ended') { if (!opened) fail(message.reason); return; }
      if (message.type === 'joined' && message.peer || message.type === 'peer-joined') { await offer(); return; }
      if (message.type !== 'signal') return;
      if (message.description) {
        await pc.setRemoteDescription(message.description);
        for (const candidate of candidates.splice(0)) await pc.addIceCandidate(candidate);
        if (message.description.type === 'offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          if (signal.completeICE) await gatherICE(pc);
          if (!closed) await sendSignal({ type: 'signal', description: pc.localDescription.toJSON() });
        }
      } else if (message.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(message.candidate);
        else if (candidates.length < 64) candidates.push(message.candidate);
      }
    }).catch((error) => fail(msg.runtime.pairingFailed(error.message || error.name || msg.runtime.unknown)));
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    control?.close();
    pose?.close();
    pc.close();
    signal.close();
  }
  return {
    send(message) { if (control?.readyState === 'open' && control.bufferedAmount < 16384) { control.send(JSON.stringify({ ...message, version: PROTOCOL })); return true; } return false; },
    pose(buffer) { if (pose?.readyState === 'open' && pose.bufferedAmount === 0) pose.send(buffer); },
    get connected() { return !closed && opened && pc.connectionState === 'connected'; },
    close,
  };
}

export const scaleText = (value) => `${Number(value.toFixed(2))}x`;
