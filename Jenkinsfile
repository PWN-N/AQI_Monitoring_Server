pipeline {

    agent any

    options {
        skipDefaultCheckout(true)
        timestamps()
    }

    // ENVIRONMENT VARIABLES
    environment {
        DOCKER_ID = 'pwnnanaware'

        BACKEND  = "${DOCKER_ID}/aqi-backend"
        FRONTEND = "${DOCKER_ID}/aqi-frontend"

        EC2_HOST = '54.66.70.83'
        EC2_USER = 'ubuntu'
        EC2_DIR  = '/home/ubuntu/aqi-deployment'
    }

    stages {
        // 1. CHECKOUT
        // Pull source code from GitHub

        stage('Checkout') {
            steps {
                echo 'Checking out source code from GitHub'

                git branch: 'main',
                    url: 'https://github.com/PWN-N/AQI_Monitoring_Server.git'
            }
        }

        // 2. BUILD
        // Build backend and frontend images

        stage('Build') {
            steps {

                echo 'Building backend Docker image'

                sh '''
                    docker build \
                    -t $BACKEND:$BUILD_NUMBER \
                    -t $BACKEND:latest \
                    -f Dockerfile .
                '''

                echo 'Building frontend Docker image'

                sh '''
                    docker build \
                    -t $FRONTEND:$BUILD_NUMBER \
                    -t $FRONTEND:latest \
                    -f dashboard/Dockerfile ./dashboard
                '''
            }
        }

        // 3. PUSH
        // Push Docker images to Docker Hub

        stage('Push') {
            steps {

                withCredentials([
                    usernamePassword(
                        credentialsId: 'dockerhub-credentials',
                        usernameVariable: 'DOCKER_USERNAME',
                        passwordVariable: 'DOCKER_PASSWORD'
                    )
                ]) {

                    sh '''
                        set +x

                        echo "$DOCKER_PASSWORD" |
                        docker login -u "$DOCKER_USERNAME" --password-stdin

                        docker push $BACKEND:$BUILD_NUMBER
                        docker push $BACKEND:latest

                        docker push $FRONTEND:$BUILD_NUMBER
                        docker push $FRONTEND:latest

                        docker logout
                    '''
                }
            }
        }

        // 4. DEPLOY
        stage('Deploy to EC2') {

            steps {

                echo 'Connecting to AWS EC2'

                sshagent(credentials: ['ec2-ssh-key']) {

                    sh '''
                        set -e

                        ssh -o StrictHostKeyChecking=accept-new \
                            "$EC2_USER@$EC2_HOST" "

                            set -e

                            echo 'Connected to EC2 successfully'

                            cd $EC2_DIR

                            echo 'Pulling latest Docker images'

                            docker compose pull

                            echo 'Deploying updated containers'

                            docker compose up -d --remove-orphans

                            echo 'Checking container status'

                            docker compose ps

                            echo 'Verifying backend health'

                            docker inspect \
                                --format='{{.State.Health.Status}}' \
                                aqi-backend | grep -qx healthy

                            echo 'Backend is healthy'

                            echo 'Deployment completed successfully'
                        "
                    '''
                }
            }
        }
    }

    // POST BUILD ACTIONS
    post {

        success {
            echo 'AQI CI/CD Pipeline completed successfully!'
        }

        failure {
            echo 'AQI CI/CD Pipeline failed. Check Console Output.'
        }
    }
}