def run(state, args):
    mass = args["mass"]
    if not 0 < mass <= 1000:
        raise ValueError("Mass must be in (0, 1000] kg")
    moon = args["planet"] == "moon"
    force = round(mass * (1.62 if moon else 3.71), 2)
    record = {**args, "force": force, "number": state["number"] + 1}
    return {
        "patch": {**record, "tint": "#9fbaf4" if moon else "#e47949",
                  "records": [record, *state["records"][:3]]},
        "result": {"mass_kg": mass, "weight_N": force, "number": record["number"]},
        "motion": [["orbit"]]
    }
