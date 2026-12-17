def wuji_finger_geoms(model, side, finger, *, tip=False):
    prefix = f"{side}/{side[0]}_{finger}"
    return [
        g
        for g in range(model.ngeom)
        if model.geom_contype[g]
        and model.body(int(model.geom_bodyid[g])).name.startswith(prefix)
        and (
            not tip
            or model.body(int(model.geom_bodyid[g])).name.endswith("_tip_sensor_frame")
        )
    ]
