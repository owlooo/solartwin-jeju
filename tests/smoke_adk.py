import asyncio
from google.adk import Workflow

async def main():
    print("Testing ADK 2.x Workflow...")
    
    # Very simple minimal smoke test
    try:
        workflow = Workflow(name="smoke_test")
        print("Workflow instantiated:", workflow.name)
    except Exception as e:
        print("Error:", e)

if __name__ == "__main__":
    asyncio.run(main())
