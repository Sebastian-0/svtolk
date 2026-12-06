import argparse
import logging
import sys

import uvicorn

from svtsubs.config import Settings
from svtsubs.services import ConfigError, build_services
from svtsubs.web.app import create_app

log = logging.getLogger("svtsubs")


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
    settings = Settings()
    try:
        services = build_services(settings)
    except ConfigError as e:
        sys.exit(f"Configuration error: {e}")
    if settings.translator == "openai":
        log.info(
            "Translating with %s at %s", settings.openai_model, settings.openai_base_url
        )
    else:
        log.info("Translating with Anthropic %s", settings.anthropic_model)
    app = create_app(services)
    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
