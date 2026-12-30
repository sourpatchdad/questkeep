bind = "0.0.0.0:8080"
workers = 2
threads = 4
timeout = 30
# No line per request. A request too broken to read still leaves a warning with the sender's address.
accesslog = None
worker_tmp_dir = "/dev/shm"  # noqa: S108
control_socket_disable = True
