import os
from google.cloud import bigquery
from google import genai

def check_gcp():
    print("Checking GCP ADC and BigQuery...")
    try:
        bq_client = bigquery.Client()
        print(f"BigQuery Client initialized. Project: {bq_client.project}")
        
        # Try a simple query
        query = "SELECT 1 AS test_col"
        query_job = bq_client.query(query)
        results = query_job.result()
        for row in results:
            print(f"BQ Query Result: {row.test_col}")
    except Exception as e:
        print(f"BigQuery Error: {e}")

    print("\nChecking Vertex AI (gemini-3.8-flash)...")
    try:
        # Using google-genai SDK
        client = genai.Client(http_options={"api_version": "v1beta"})
        # The user requested location="global", which is default for Vertex AI if configured, 
        # but we need to ensure we are using Vertex AI.
        # If ADC is set, google-genai will use Vertex AI if we specify vertexai=True or if environment variables are set.
        # Let's just try a simple call.
        response = client.models.generate_content(
            model="gemini-3.8-flash",
            contents="Hello, are you there?"
        )
        print(f"Vertex AI Response: {response.text}")
    except Exception as e:
        print(f"Vertex AI Error: {e}")

if __name__ == "__main__":
    check_gcp()
