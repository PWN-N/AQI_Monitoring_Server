
pipeline {
    agent any

    options {
        skipDefaultCheckout(true)
        timestamps()
        disableConcurrentBuilds()
    }

    parameters {
        booleanParam(
            name: 'DEPLOY_TO_EC2',
            defaultValue: false,
            description: 'Deploy to AWS EC2 after successful Docker image push'
        )
    }

    environment {
        DOCKER_ID = 'pwnnanaware'

        BACKEND  = "${DOCKER_ID}/aqi-backend"
        FRONTEND = "${DOCKER_ID}/aqi-frontend"

        EC2_HOST = '13.207.247.125'
        EC2_USER = 'ubuntu'
        EC2_DIR  = '/home/ubuntu/aqi-deployment'
    }

    stages {

        stage('Checkout') {
            steps {
                echo 'Checking out AQI source code'

                git branch: 'main',
                    url: 'https://github.com/PWN-N/AQI_Monitoring_Server.git'
            }
        }

        stage('Build') {
            steps {
                echo 'Building backend Docker image'

                sh '''
                    set -e

                    docker build \
                        -t $BACKEND:$BUILD_NUMBER \
                        -t $BACKEND:latest \
                        -f Dockerfile .
                '''

                echo 'Building frontend Docker image'

                sh '''
                    set -e

                    docker build \
                        -t $FRONTEND:$BUILD_NUMBER \
                        -t $FRONTEND:latest \
                        -f dashboard/Dockerfile ./dashboard
                '''
            }
        }

        stage('Push to Docker Hub') {
            steps {
                withCredentials([
                    usernamePassword(
                        credentialsId: 'aqiDockerhubCredentials',
                        usernameVariable: 'DOCKER_USERNAME',
                        passwordVariable: 'DOCKER_PASSWORD'
                    )
                ]) {
                    sh '''
                        set -e
                        set +x

                        trap 'docker logout >/dev/null 2>&1 || true' EXIT

                        echo "$DOCKER_PASSWORD" |
                            docker login \
                                -u "$DOCKER_USERNAME" \
                                --password-stdin

                        docker push $BACKEND:$BUILD_NUMBER
                        docker push $BACKEND:latest

                        docker push $FRONTEND:$BUILD_NUMBER
                        docker push $FRONTEND:latest
                    '''
                }
            }
        }

        stage('Verify EC2 SSH') {
            steps {
                echo 'Verifying SSH connectivity to AQI EC2 instance'

                sshagent(credentials: ['aqi-ec2-ssh-key']) {
                    sh '''
                        set -e

                        ssh \
                            -o BatchMode=yes \
                            -o StrictHostKeyChecking=yes \
                            "$EC2_USER@$EC2_HOST" \
                            "hostname && whoami"
                    '''
                }
            }
        }

        stage('Deploy to AWS EC2') {
            when {
                expression {
                    params.DEPLOY_TO_EC2 == true
                }
            }

            steps {
                echo 'Deploying AQI application to AWS EC2'

                sshagent(credentials: ['aqi-ec2-ssh-key']) {
                    sh '''
                        set -e

                        ssh \
                            -o BatchMode=yes \
                            -o StrictHostKeyChecking=yes \
                            "$EC2_USER@$EC2_HOST" \
                            "bash -s -- '$EC2_DIR'" <<'REMOTE'

                        set -euo pipefail

                        EC2_DIR="$1"

                        echo "Connected to EC2"

                        cd "$EC2_DIR"

                        echo "Validating Docker Compose configuration"

                        docker compose -f Docker-compose.yml config --quiet

                        echo "Pulling latest Docker images"

                        docker compose -f Docker-compose.yml pull

                        echo "Deploying containers"

                        docker compose -f Docker-compose.yml up -d --remove-orphans

                        echo "Checking container status"

                        docker compose -f Docker-compose.yml ps

                        echo "Waiting for backend health check"

                        STATUS="starting"

                        for attempt in $(seq 1 30); do

                            STATUS=$(docker inspect \
                                --format='{{.State.Health.Status}}' \
                                aqi-backend 2>/dev/null || true)

                            if [ "$STATUS" = "healthy" ]; then
                                break
                            fi

                            echo "Backend status: ${STATUS:-starting}. Attempt $attempt/30"

                            sleep 5
                        done

                        if [ "$STATUS" != "healthy" ]; then

                            echo "Backend health verification failed"

                            docker logs --tail 100 aqi-backend

                            exit 1
                        fi

                        echo "Backend is healthy"

                        echo "Checking frontend container"

                        docker inspect \
                            --format='{{.State.Status}}' \
                            aqi-frontend | grep -qx running

                        echo "Frontend is running"

                        echo "Production deployment completed successfully"

REMOTE
                    '''
                }
            }
        }
    }

    post {
        success {
            echo 'AQI CI/CD pipeline completed successfully!'
        }

        failure {
            echo 'AQI CI/CD pipeline failed. Check Console Output.'
        }

        always {
            echo 'AQI pipeline execution finished.'
        }
    }
}
