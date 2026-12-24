from ...shared.build.tangram.scene import TangramScene


class PuzzleScene(TangramScene):
    def export_metadata(self):
        model = self.model
        meta = {
            "board": self.board,
            "board_mocap": self.board_mocap,
            "targets_pieces": self.targets,
            "footprints": self.footprints,
            "sockets": self.sockets,
            "piece_v": self.piece_v,
            "finger_masks": self.finger_contact_masks,
            "floor_geom": self.floor_geom,
            "plate_geoms": sorted(self.plate_geoms),
            "body_geoms": model.geom_bodyid,
        }
        if not self.sampler.assembled:
            meta["layouts"] = [
                {"board": layout.board, "pieces": layout.pieces, "index": layout.index}
                for layout in (self.sampler.sample() for _ in range(20))
            ]
        return meta


def create_scene(grippers):
    return PuzzleScene(grippers=grippers, seed=7)
