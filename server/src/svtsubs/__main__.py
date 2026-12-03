import argparse
import logging

import uvicorn

from svtsubs.config import Settings
from svtsubs.services import build_services
from svtsubs.web.app import create_app


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="svtsubs", description="SVT Play subtitle translator"
    )
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    app = create_app(build_services(Settings()))
    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
