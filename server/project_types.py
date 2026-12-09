import json
from typing import Any

from fastapi import HTTPException

from . import models


PROJECT_TYPE_NORMAL = "normal"
PROJECT_TYPE_PYBRICKS = "pybricks"
PROJECT_TYPE_SPIKE = "spike"
EDITOR_MODE_TEXT = "text"
EDITOR_MODE_BLOCKS = "blocks"
NORMAL_PROJECT_STARTER = "# main entry point\n\nprint('Hello from your new project!')\n"

PYBRICKS_PROJECT_STARTER = """from pybricks.hubs import PrimeHub
from pybricks.tools import wait

hub = PrimeHub()

while True:
    print("PyBricks project ready")
    wait(1000)
"""
SPIKE_PROJECT_STARTER = """import color
import motor_pair
import runloop
from hub import light, port

async def main():
    light.color(light.POWER, color.AZURE)
    motor_pair.pair(motor_pair.PAIR_1, port.A, port.B)
    await motor_pair.move_for_time(motor_pair.PAIR_1, 1500, 0, velocity=550)
    await runloop.sleep_ms(500)
    light.color(light.POWER, color.BLACK)

runloop.run(main())
print("SPIKE project ready")
"""

PYBRICKS_BLOCKS_STARTER = json.dumps(
    {
        "blocks": {
            "languageVersion": 0,
            "blocks": [
                {
                    "type": "blockGlobalSetup",
                    "id": "pycollab-upstream-setup",
                    "x": 150,
                    "y": 100,
                    "deletable": False,
                },
                {
                    "type": "blockGlobalStart",
                    "id": "pycollab-upstream-program",
                    "x": 150,
                    "y": 300,
                    "deletable": False,
                    "next": {
                        "block": {
                            "type": "blockPrint",
                            "id": "pycollab-upstream-print",
                            "extraState": {"optionLevel": 0},
                            "inputs": {
                                "TEXT0": {
                                    "shadow": {
                                        "type": "text",
                                        "id": "pycollab-upstream-print-text",
                                        "fields": {"TEXT": "Hello, world!"},
                                    }
                                }
                            },
                        }
                    },
                }
            ]
        },
    }
)
SPIKE_BLOCKS_STARTER = json.dumps(
    {
        "blocks": {
            "languageVersion": 0,
            "blocks": [
                {
                    "type": "spike_when_started",
                    "id": "pycollab-spike-start",
                    "x": 96,
                    "y": 72,
                    "deletable": False,
                }
            ],
        },
        "pycollabSpike": {"extensions": []},
    }
)


def _project_starter_content(project_type: str) -> str:
    if project_type == PROJECT_TYPE_PYBRICKS:
        return PYBRICKS_PROJECT_STARTER
    if project_type == PROJECT_TYPE_SPIKE:
        return SPIKE_PROJECT_STARTER
    return NORMAL_PROJECT_STARTER


def _default_project_editor_mode(project_type: str) -> str:
    return EDITOR_MODE_BLOCKS if project_type == PROJECT_TYPE_SPIKE else EDITOR_MODE_TEXT


def _project_supports_blocks(project_or_type: Any) -> bool:
    project_type = getattr(project_or_type, "project_type", project_or_type)
    return (project_type or PROJECT_TYPE_NORMAL) in {PROJECT_TYPE_PYBRICKS, PROJECT_TYPE_SPIKE}


def _block_workspace_starter(project_or_type: Any) -> str:
    project_type = getattr(project_or_type, "project_type", project_or_type)
    return SPIKE_BLOCKS_STARTER if (project_type or PROJECT_TYPE_NORMAL) == PROJECT_TYPE_SPIKE else PYBRICKS_BLOCKS_STARTER


def _ensure_blocks_project(project: models.Project) -> None:
    if _project_supports_blocks(project):
        return
    raise HTTPException(status_code=400, detail="Block files are only supported for robotics projects")
