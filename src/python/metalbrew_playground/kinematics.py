def solve_qp(model, H, f, lower, upper):
    return model._backend.qp(H, f, lower, upper)
