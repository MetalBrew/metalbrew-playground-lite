"""MuJoCo references resolved against the compiled workspace, never by export order."""


def ref(kind, name):
    return {"$mj": kind, "name": name}


def contact(model, index):
    geom = model.geom(index)
    if geom.name:
        return ref("geom", geom.name)
    body = model.body(int(model.geom_bodyid[index]))
    mask = int(model.geom_contype[index])
    start = int(body.geomadr[0])
    if sum(model.geom_contype[start : start + int(body.geomnum[0])] == mask) != 1:
        raise ValueError(f"Ambiguous contact on {body.name}, name the geom")
    return {**ref("contact", body.name), "contype": mask}


def bindings(model, **extensions):
    return {
        "bindings": extensions,
        "layout": {
            "bodies": [model.body(i).name for i in range(model.nbody)],
            "joints": [
                [
                    model.joint(i).name
                    or [int(owner), i - int(model.body_jntadr[owner])],
                    int(model.jnt_type[i]),
                ]
                for i, owner in enumerate(model.jnt_bodyid)
            ],
            "free": {
                str(i): model.qpos0[int(adr) : int(adr) + 7].tolist()
                for i, adr in enumerate(model.jnt_qposadr)
                if model.jnt_type[i] == 0
            },
            "world": [
                [*model.geom_pos[i].tolist(), *model.geom_quat[i].tolist()]
                for i in range(model.body_geomnum[0])
            ],
            "actuators": [model.actuator(i).name for i in range(model.nu)],
            "equalities": [model.equality(i).name for i in range(model.neq)],
            "pairs": [model.pair(i).name for i in range(model.npair)],
            "geoms": [
                model.geom(i).name or int(model.geom_bodyid[i])
                for i in range(model.ngeom)
            ],
        },
    }
