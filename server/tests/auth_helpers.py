from server import auth, models


def authenticated_user(db, user_id):
    """Load a user through the real token check, exactly as a route receives it."""
    user = db.get(models.User, user_id)
    token = auth.create_user_access_token(user)
    return auth.get_current_user(token=token, db=db)
