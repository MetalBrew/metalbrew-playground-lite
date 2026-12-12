# Automatic Visual Servoing

First look, then reach. The robot uses virtual color and depth cameras to estimate the position and orientation of a red cube on the table. It aligns the gripper, approaches the cube and tries to lift it.

Bring perception, decisions and motion together in a Python notebook. Playground provides RGB-D images, tool pose fitting and position commands. The robot SDK controls the gripper.

## Try it

- Run just the perception cell. Compare the camera view of the table with the estimated target position.
- Run the grasp sequence. Watch the gripper align above the cube, descend and wait for contact with both fingers before lifting.
- Change the approach height, lift distance or observation period. Compare movement and feedback.
- Use DAQP to fit a grasp pose from the current joint state.

## Tips

**Check visibility first.** The perception cell displays live camera images. If the gripper briefly blocks the cube, the code combines the last valid observation with pose feedback. If localization fails, contact is unstable or the target is out of reach, read the message and reset the scene to try again.

**Change one thing at a time.** Start with the complete sequence and adjust a single parameter. The robot holds its pose until you run the motion cell.

## From pixels to a grasp

NumPy selects red pixels in the RGB image. Depth values back-project them into 3D points. The top face gives the center and orientation of the cube. The code tries wrist and head cameras in sequence.

The robot observes the target periodically and tracks the updated grasp pose in a position control session. MuJoCo computes contact forces. The lift starts once both fingers make contact.

Edit perception, planning and execution together. Try different recognition methods and grasp strategies to see how vision corrects motion.
