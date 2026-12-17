import numpy as np
from IPython.display import display
from PIL import Image


def show_frame(name, frame):
    display(Image.fromarray(frame.rgb))
    print(name, frame.time, "s", frame.depth.shape)


def nearest_pixel(depth):
    valid = np.isfinite(depth) & (depth > 0)
    count = np.count_nonzero(valid)
    if not count:
        raise ValueError("No valid depth pixels / 无有效深度像素")
    index = np.argmin(np.where(valid, depth, np.inf))
    return count, np.unravel_index(index, depth.shape)