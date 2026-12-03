const ApiError = require("../utils/ApiError");

function authorize(...allowedRoles) {
  return function roleGuard(req, res, next) {
    if (!req.user) return next(ApiError.unauthorized());
    if (!allowedRoles.includes(req.user.role)) {
      return next(ApiError.forbidden("You do not have permission to access this resource"));
    }
    return next();
  };
}

const adminOnly = authorize("admin");
const internalOnly = authorize("admin", "staff");
const customerOnly = authorize("customer");

module.exports = {
  authorize,
  adminOnly,
  internalOnly,
  customerOnly,
};
