import os
from google.cloud import bigquery
from google import genai

def check_gcp():
    print("Checking GCP ADC and BigQuery...")
    project_id = None
    try:
        bq_client = bigquery.Client()
        project_id = bq_client.project
        print(f"BigQuery Client initialized. Project: {project_id}")
        
        # 1. Simple query
        query = "SELECT 1 AS test_col"
        results = bq_client.query(query).result()
        for row in results:
            print(f"BQ Query Result: {row.test_col}")

        # 2. Test dataset creation
        dataset_id = f"{project_id}.solartwin_smoke_test"
        dataset = bigquery.Dataset(dataset_id)
        dataset.location = "US"
        dataset = bq_client.create_dataset(dataset, exists_ok=True)
        print(f"BQ Dataset Create/Exists OK: {dataset.dataset_id}")

        # 3. Test BQML model creation
        bqml_query = f"""
        CREATE OR REPLACE MODEL `{dataset_id}.smoke_linreg`
        OPTIONS(model_type='linear_reg', input_label_cols=['y']) AS
        SELECT 1.0 AS x, 2.0 AS y UNION ALL
        SELECT 2.0 AS x, 4.0 AS y UNION ALL
        SELECT 3.0 AS x, 6.0 AS y
        """
        bq_client.query(bqml_query).result()
        print("BQML CREATE MODEL OK: smoke_linreg")

        # Clean up smoke test dataset
        bq_client.delete_dataset(dataset_id, delete_contents=True, not_found_ok=True)
        print("BQ Smoke Test Dataset Cleaned Up.")
    except Exception as e:
        print(f"BigQuery / BQML Error: {e}")

    print("\nChecking Vertex AI (location='global', model='gemini-3.8-flash')...")
    try:
        client = genai.Client(
            vertexai=True,
            project=project_id,
            location="global",
        )
        response = client.models.generate_content(
            model="gemini-3.8-flash",
            contents="Reply with OK if you can hear me."
        )
        print(f"Vertex AI Response: {response.text.strip()}")
    except Exception as e:
        print(f"Vertex AI Error: {e}")

if __name__ == "__main__":
    check_gcp()
