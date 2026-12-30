web: cd backend && gunicorn -w 2 --threads 8 -b 0.0.0.0:${PORT:-5000} --timeout 120 --access-logfile - --error-logfile - app:app
