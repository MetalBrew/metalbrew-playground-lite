# RoboAPI

Connect MetalBrew to PokeBot’s RoboAPI. The model uses live wrist images and robot state to plan successive pick, place and sorting actions. Playground executes each response in MuJoCo without substituting preset trajectories.

Open Settings → Models → Robot control to configure RoboAPI, then select an example or enter an English instruction. An optional LLM can translate prompts or generate a completion rule for this scene. If no rule is available, stop the task manually when it succeeds.
