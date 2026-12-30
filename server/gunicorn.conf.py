bind = "0.0.0.0:8080"
workers = 2
threads = 4
timeout = 30
# Requests are not logged: an address can name a person or a space.
accesslog = None
worker_tmp_dir = "/dev/shm"  # noqa: S108
control_socket_disable = True
